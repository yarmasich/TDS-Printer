"""Read-only Brother and Panduit SNMP snapshots. Never touches the raster/printing socket.

Brother developer FAQ specifies this fixed OID for QL-1110NWB. Its octet value
uses the ESC/P reference docp100367, pp90–91 (not the raster status layout).
A ready snapshot is not print completion or a guarantee of remaining paper.
"""
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import ipaddress
import os
import secrets
import socket
from threading import Lock
from time import monotonic

# BER encoding of 1.3.6.1.4.1.2435.3.3.9.1.6.1.0; no caller-defined OIDs.
_STATUS_OID = bytes.fromhex('2b06010401930303030901060100')
# Fixed Printer-MIB prtMarkerLifeCount. A global counter, not a job receipt.
_COUNTER_OID = bytes.fromhex('2b060102012b0a0201040101')
# SNMPv2-MIB sysDescr.0, HOST-RESOURCES-MIB hrDeviceType.1, hrPrinterStatus.1
# and hrPrinterDetectedErrorState.1 (RFC 2790), and Printer-MIB
# prtCoverStatus.1.1. The cab-built DP4600H reports an open printhead ONLY in
# prtCoverStatus: idle, no error flags and "Ready" on its own display.
_PANDUIT_OIDS = tuple(bytes.fromhex(oid) for oid in (
    '2b06010201010100', '2b06010201190302010201',
    '2b06010201190305010101', '2b06010201190305010201',
    '2b060102012b060101030101',
))
_COVER_OPEN = {3, 5}  # coverOpen, interlockOpen
_NO_SUCH = {0x80, 0x81}  # noSuchObject, noSuchInstance
PANDUIT_SNMP_DESCRIPTIONS = {
    'DP4300M': b'Panduit DP4300M label printer',
    'DP4300H': b'Panduit DP4300H label printer',
    # Verified live 2026-11-17: this description, device index 1 and a
    # prtCoverTable row 1.1. A different identity or index yields unknown.
    'DP4600H': b'Panduit DP4600H label printer',
}
_HR_DEVICE_PRINTER = bytes.fromhex('2b0601020119030105')
_HEADER = bytes.fromhex('802042344430')
_MODELS = {'QL-1110NWB', 'QL-1110NWBc'}
_TIMEOUT = 0.5
# A print waits longer for each answer than the status poll does. A Wi-Fi printer that goes quiet
# for a second is usually still printing, and an answer missed at 0.5 s left its label unconfirmed.
_PRINT_TIMEOUT = 1.5
_CACHE_TTL = 5.0
# A concurrent caller may reuse the previous reading this long while a probe is in flight.
_STALE_LIMIT = 60.0
_CACHE_LIMIT = 1024
_REQUEST_LIMIT = 32
_cache = OrderedDict()
_inflight = set()
_lock = Lock()


def _tlv(tag, value):
    size = len(value)
    length = bytes([size]) if size < 128 else bytes([0x82]) + size.to_bytes(2, 'big')
    if size >= 128 and size < 256:
        length = bytes([0x81, size])
    return bytes([tag]) + length + value


def _integer(value):
    data = value.to_bytes(max(1, (value.bit_length() + 7) // 8), 'big')
    if data[0] & 0x80:
        data = b'\x00' + data
    return _tlv(2, data)


class _Reader:
    """Small, strict definite-length BER reader for a single fixed SNMP reply."""
    def __init__(self, data):
        self.data, self.pos = data, 0

    def value(self, tag):
        if self.pos + 2 > len(self.data) or self.data[self.pos] != tag:
            raise ValueError('Unexpected BER field')
        self.pos += 1
        size = self.data[self.pos]
        self.pos += 1
        if size & 0x80:
            count = size & 0x7f
            if count not in (1, 2) or self.pos + count > len(self.data):
                raise ValueError('Invalid BER length')
            raw = self.data[self.pos:self.pos + count]
            self.pos += count
            size = int.from_bytes(raw, 'big')
            if raw[0] == 0 or size < 128:
                raise ValueError('Noncanonical BER length')
        end = self.pos + size
        if end > len(self.data):
            raise ValueError('Truncated BER')
        value = self.data[self.pos:end]
        self.pos = end
        return value

    def integer(self):
        data = self.value(2)
        if not data or len(data) > 4 or data[0] & 0x80:
            raise ValueError('Invalid nonnegative integer')
        if len(data) > 1 and data[0] == 0 and not data[1] & 0x80:
            raise ValueError('Noncanonical integer')
        return int.from_bytes(data, 'big')

    def done(self):
        if self.pos != len(self.data):
            raise ValueError('Trailing BER fields')


def _request(request_id, community, oid=_STATUS_OID):
    if oid not in (_STATUS_OID, _COUNTER_OID):
        raise ValueError("Unsupported OID")
    return _get_request(request_id, community, 0, (oid,))


def _get_request(request_id, community, version, oids):
    bindings = b''.join(_tlv(0x30, _tlv(6, oid) + _tlv(5, b'')) for oid in oids)
    pdu = _tlv(0xa0, _integer(request_id) + _integer(0) + _integer(0) + _tlv(0x30, bindings))
    return _tlv(0x30, _integer(version) + _tlv(4, community) + pdu)


def _response_bindings(data, request_id, community, version):
    if len(data) > 4096:
        raise ValueError('Oversized response')
    outer = _Reader(data)
    message = _Reader(outer.value(0x30)); outer.done()
    if message.integer() != version or message.value(4) != community:
        raise ValueError('Unexpected SNMP identity')
    pdu = _Reader(message.value(0xa2)); message.done()
    if pdu.integer() != request_id or pdu.integer() != 0 or pdu.integer() != 0:
        raise ValueError('SNMP request mismatch or error')
    bindings = _Reader(pdu.value(0x30)); pdu.done()
    return bindings


def _counter32(raw):
    if not raw or len(raw) > 5 or raw[0] & 0x80:
        raise ValueError('Invalid Counter32')
    if len(raw) > 1 and raw[0] == 0 and not raw[1] & 0x80:
        raise ValueError('Noncanonical Counter32')
    counter = int.from_bytes(raw, 'big')
    if counter > 0xffffffff:
        raise ValueError('Counter32 overflow')
    return counter


def _response(data, request_id, community, oid=_STATUS_OID):
    if oid not in (_STATUS_OID, _COUNTER_OID):
        raise ValueError("Unsupported OID")
    bindings = _response_bindings(data, request_id, community, 0)
    binding = _Reader(bindings.value(0x30)); bindings.done()
    if binding.value(6) != oid:
        raise ValueError('Unexpected OID')
    if oid == _COUNTER_OID:
        raw = binding.value(0x41); binding.done()
        return _counter32(raw)
    status = binding.value(4); binding.done()
    if len(status) != 32:
        raise ValueError('Invalid status size')
    return status


def _unknown():
    # `warnings` and `counter` are filled only by the verified Panduit read.
    return dict(state='unknown', media_width_mm=None, media_type='unknown',
                checked_at=datetime.now(timezone.utc).isoformat(), warnings=[], counter=None)


def _copy(result):
    # Callers get their own warnings list, so no caller can edit the cache.
    return {**result, 'warnings': list(result.get('warnings', ()))}


def parse_status(data):
    result = _unknown()
    if len(data) != 32 or data[:6] != _HEADER:
        return result
    # Reject unknown modes/phases/reserved bits instead of guessing readiness.
    if any(data[i] for i in (6, 7, 12, 15, 16, 19, 20, 21, 22, 23, *range(24, 32))):
        return result
    if data[18] not in (0, 2):
        return result
    error1, error2 = data[8], data[9]
    if error1 & ~0x35 or error2 & ~0xd7:
        return result
    media = {0: 'none', 10: 'continuous', 11: 'die_cut'}.get(data[11])
    if media is None:
        return result
    width, length = data[10], (data[13] << 8) | data[17]
    result.update(media_type=media, media_width_mm=width or None)
    if error2 & 0x10:
        result['state'] = 'cover_open'
    elif error1 & 1 or media == 'none':
        result['state'] = 'no_media'
    elif error1 & ~0x10 or error2 or data[18] == 2:
        result['state'] = 'error'
    elif error1 & 0x10:
        result['state'] = 'busy'
    elif width and ((media == 'continuous' and length == 0) or (media == 'die_cut' and length > 0)):
        result['state'] = 'ready'
    return result


def _exchange(ip, port, request, timeout=_TIMEOUT):
    # Numeric configured addresses avoid unbounded DNS resolution in status polling.
    address = ipaddress.ip_address(ip)
    family = socket.AF_INET6 if address.version == 6 else socket.AF_INET
    deadline = monotonic() + timeout
    def remaining():
        budget = deadline - monotonic()
        if budget <= 0:
            raise TimeoutError('Status deadline exceeded')
        return budget
    with socket.socket(family, socket.SOCK_DGRAM) as sock:
        sock.settimeout(remaining())
        sock.connect((str(address), port))  # Connected UDP accepts only this peer.
        sock.settimeout(remaining())
        sock.send(request)
        sock.settimeout(remaining())
        return sock.recv(4097)


def _probe_value(ip, community, port=161, oid=_STATUS_OID, timeout=_TIMEOUT):
    request_id = secrets.randbelow(0x7ffffffe) + 1
    packet = _exchange(ip, port, _request(request_id, community, oid), timeout)
    return _response(packet, request_id, community, oid)


# hrPrinterDetectedErrorState bits that never stop a print: (octet, mask, name).
_WARNINGS = ((0, 0x80, 'media_low'), (0, 0x20, 'ribbon_low'), (1, 0x02, 'maintenance_due'))
_WARNING_MASKS = (0x80 | 0x20, 0x02)


def _panduit_state(status, flags, cover=None):
    """``(state, warnings)`` from hrPrinterStatus, the error flags and the cover."""
    if status not in range(1, 6) or len(flags) not in (1, 2):
        return 'unknown', []
    # RFC 2790 numbers bits MSB first. Recognized faults outrank warnings.
    warnings = [name for octet, mask, name in _WARNINGS if octet < len(flags) and flags[octet] & mask]
    primary = flags[0]
    if primary & 0x08 or cover in _COVER_OPEN:
        return 'cover_open', warnings
    if primary & 0x40:
        return 'no_media', warnings
    if primary & 0x17:  # No toner/ribbon, jam, offline or service requested.
        return 'error', warnings
    if any(flag & ~mask for flag, mask in zip(flags, _WARNING_MASKS)):
        return 'unknown', warnings  # An unrecognised bit is never read as ready.
    return {3: 'ready', 4: 'busy', 5: 'busy'}.get(status, 'unknown'), warnings


def _panduit_counter(ip, community, port):
    """Printer-MIB prtMarkerLifeCount.1.1 in its own GET, or None.

    Separate from the status GET so a model without the counter can never
    spoil the status reading. Unsupported, silent or malformed reads as None.
    """
    request_id = secrets.randbelow(0x7ffffffe) + 1
    try:
        packet = _exchange(ip, port, _get_request(request_id, community, 1, (_COUNTER_OID,)))
        bindings = _response_bindings(packet, request_id, community, 1)
        binding = _Reader(bindings.value(0x30)); bindings.done()
        if binding.value(6) != _COUNTER_OID:
            raise ValueError('Unexpected counter OID')
        if binding.pos < len(binding.data) and binding.data[binding.pos] in _NO_SUCH:
            if binding.value(binding.data[binding.pos]):
                raise ValueError('Invalid SNMP exception value')
            binding.done()
            return None
        raw = binding.value(0x41); binding.done()
        return _counter32(raw)
    except (OSError, ValueError, OverflowError):
        return None


def _panduit_probe(ip, community, port, model):
    request_id = secrets.randbelow(0x7ffffffe) + 1
    request = _get_request(request_id, community, 1, _PANDUIT_OIDS)
    packet = _exchange(ip, port, request)
    bindings = _response_bindings(packet, request_id, community, 1)
    values = []
    for oid, tag in zip(_PANDUIT_OIDS, (4, 6, 2, 4, 2)):
        binding = _Reader(bindings.value(0x30))
        if binding.value(6) != oid:
            raise ValueError('Unexpected Panduit OID')
        if oid == _PANDUIT_OIDS[-1] and binding.pos < len(binding.data) and binding.data[binding.pos] in _NO_SUCH:
            # A model without the cover row must keep its flag reading.
            if binding.value(binding.data[binding.pos]):
                raise ValueError('Invalid SNMP exception value')
            values.append(None)
        else:
            values.append(binding.integer() if tag == 2 else binding.value(tag))
        binding.done()
    bindings.done()
    description, device_type, printer_status, flags, cover = values
    result = _unknown()
    if description == PANDUIT_SNMP_DESCRIPTIONS[model] and device_type == _HR_DEVICE_PRINTER:
        result['state'], result['warnings'] = _panduit_state(printer_status, flags, cover)
        # Only a verified identity is asked for its counter; the state is final here.
        result['counter'] = _panduit_counter(ip, community, port)
    return result


def _probe(ip, community, port=161, timeout=_TIMEOUT):
    return parse_status(_probe_value(ip, community, port, _STATUS_OID, timeout))


def print_snapshot(printer):
    """Uncached independent GETs; unsupported counter never hides paper errors.

    At most two probes of _PRINT_TIMEOUT each. No secrets or raw SNMP values leave this module.
    """
    result = {'status': _unknown(), 'counter': None}
    if printer.model not in _MODELS or not printer.snmp_enabled:
        return result
    community = (printer.snmp_community if printer.snmp_community is not None
                 else os.getenv('BROTHER_SNMP_COMMUNITY', 'public')).encode('utf-8')
    if not community or len(community) > 128:
        return result
    try:
        result['status'] = _probe(printer.ip, community, printer.snmp_port, _PRINT_TIMEOUT)
    except (OSError, ValueError, OverflowError):
        pass
    try:
        result['counter'] = _probe_value(printer.ip, community, printer.snmp_port, _COUNTER_OID, _PRINT_TIMEOUT)
    except (OSError, ValueError, OverflowError):
        pass
    return result


def device_status(printer_id, ip, model, *, enabled=True, port=161, community_override=None, fresh=False):
    panduit = model in PANDUIT_SNMP_DESCRIPTIONS
    if not panduit and model not in _MODELS:
        return None
    if not enabled:
        return _unknown()
    if community_override is None:
        community_override = 'public' if panduit else os.getenv('BROTHER_SNMP_COMMUNITY', 'public')
    community = community_override.encode('utf-8')
    if not community or len(community) > 128:
        return _unknown()
    if panduit and fresh:
        # A deliberate retry must see a cleared fault even while the UI cache is warm.
        try:
            return _panduit_probe(ip, community, port, model)
        except (OSError, ValueError, OverflowError):
            return _unknown()
    key = (printer_id, ip, model, port, community)
    with _lock:
        cached = _cache.get(key)
        if cached is not None and monotonic() - cached[0] < _CACHE_TTL:
            _cache.move_to_end(key)
            return _copy(cached[1])
        if key in _inflight:
            # Another caller is probing this printer right now. Hand out the previous reading
            # (it keeps its own checked_at, so callers can age it) instead of a fabricated
            # unknown; only a reading older than _STALE_LIMIT, or none at all, is unknown.
            if cached is not None and monotonic() - cached[0] < _STALE_LIMIT:
                return _copy(cached[1])
            return _unknown()
        _inflight.add(key)
    result = _unknown()
    try:
        if panduit:
            result = _panduit_probe(ip, community, port, model)
        else:
            result = _probe(ip, community) if port == 161 else _probe(ip, community, port)
    except (OSError, ValueError, OverflowError):
        pass  # Disabled/blocked SNMP is unknown, never a fabricated ready state.
    finally:
        with _lock:
            _inflight.discard(key)
            _cache[key] = (monotonic(), result)
            _cache.move_to_end(key)
            while len(_cache) > _CACHE_LIMIT:
                _cache.popitem(last=False)
    return _copy(result)


# A printer that buffers a job behind an open cover reports the send as a
# success, so these hold the job instead. Anything unrecognised — SNMP off or
# silent, a low-supply warning, an unverified model — must never block a print.
_FAULTS = {
    'cover_open': 'cover is open. Close it, then print again.',
    'no_media': 'has no labels loaded. Load labels, then print again.',
    'error': 'reports a fault (ribbon, jam, offline or service). Check it, then print again.',
}


def counter_supported(printer):
    """Whether a print to this printer reads its Panduit marker counter."""
    return printer.model in PANDUIT_SNMP_DESCRIPTIONS and bool(printer.snmp_enabled)


def _fresh(printer):
    return device_status(printer.id, printer.ip, printer.model, enabled=True, port=printer.snmp_port,
                         community_override=printer.snmp_community, fresh=True)


def print_preflight(printer):
    """One fresh, uncached pre-send read: ``(fault, counter)``.

    ``fault`` is ``(state, operator sentence)`` or None, exactly as
    :func:`print_fault_state`. ``counter`` is the printer's lifetime marker
    count from the same read, or None. Warnings never hold a job.
    """
    if not counter_supported(printer):
        return None, None
    status = _fresh(printer)
    reason = _FAULTS.get(status['state']) if status else None
    fault = (status['state'], f'Printer {printer.name} {reason}') if reason else None
    return fault, status.get('counter') if status else None


def print_counter(printer):
    """Best-effort fresh counter GET after the sends: an int, or None.

    Callers ask only after :func:`print_preflight` returned a counter, so the
    device identity was verified moments earlier by that read. Informational
    only: a job still buffered in the printer may not have reached the counter
    yet, so this is never a print receipt.
    """
    if not counter_supported(printer):
        return None
    community = (printer.snmp_community if printer.snmp_community is not None else 'public').encode('utf-8')
    if not community or len(community) > 128:
        return None
    return _panduit_counter(printer.ip, community, printer.snmp_port)


def print_fault_state(printer):
    """Fresh, uncached pre-send check: ``(state, operator sentence)`` or None.

    The state is for machines (API callers branch on it), the sentence for
    whoever stands at the printer.
    """
    return print_preflight(printer)[0]


def print_fault(printer):
    """The operator-facing reason a pre-send check holds a job, or None."""
    fault = print_fault_state(printer)
    return fault[1] if fault else None


from dataclasses import dataclass, field


@dataclass(frozen=True)
class DeviceStatusConfig:
    printer_id: int
    ip: str
    model: str
    enabled: bool = True
    port: int = 161
    community: str | None = field(default=None, repr=False)

    @classmethod
    def from_printer(cls, printer):
        return cls(printer.id, printer.ip, printer.model, printer.snmp_enabled,
                   printer.snmp_port, printer.snmp_community)


def device_statuses(printers):
    """Detached authorized profiles only; <=8s socket budget.

    32 profiles / 4 workers * 1s: a verified Panduit costs its .5s status GET
    plus a separate .5s counter GET; Brother costs one .5s GET.
    """
    profiles = [p if isinstance(p, DeviceStatusConfig) else DeviceStatusConfig(*p) for p in printers]
    statuses = {p.printer_id: None for p in profiles}
    candidates = sorted(profiles, key=lambda p: p.printer_id)[:_REQUEST_LIMIT]
    def probe(p):
        return device_status(p.printer_id, p.ip, p.model, enabled=p.enabled,
                             port=p.port, community_override=p.community)
    if candidates:
        with ThreadPoolExecutor(max_workers=4) as executor:
            results = executor.map(probe, candidates)
            statuses.update((p.printer_id, result) for p, result in zip(candidates, results))
    return statuses
