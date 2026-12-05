/**
 * What the shared printers store keeps of a printer's answers, and how it asks
 * every printer. Kept apart from printerStatus.ts (how the admin words a
 * state) because the store is loaded by Print and Kiosk too: whatever it
 * imports, every operator tablet downloads. No wording lives here.
 */
import type { PingResult, PrinterStatus } from '@/api/types';

type Ping = PingResult | null | undefined;

/** The server's "Printer busy; status check skipped": its 9100 socket is held by a job. */
export const isBusyPing = (ping: PingResult) => ping.error.toLowerCase().includes('busy');

/** What a printer last reported over SNMP, and when (epoch ms) the answer arrived. */
export interface DeviceReading {
  status: NonNullable<PingResult['device_status']>;
  at: number;
}

/** A reading older than this says nothing about the printer now. */
export const DEVICE_READING_MAX_AGE_MS = 180_000;

/**
 * The ping the admin shows. A TCP-only answer (`/api/printers/ping-all`)
 * knows the printer answers and nothing about its cover or its labels, so the
 * last SNMP reading stands while the printer still answers (or is busy) and
 * the reading is recent. An offline printer is offline; a ping that carries
 * its own reading is left alone.
 */
export function withDeviceReading(
  ping: Ping, reading: DeviceReading | undefined, now: number, maxAgeMs: number = DEVICE_READING_MAX_AGE_MS,
): Ping {
  if (!ping || ping.device_status || !reading) return ping;
  if (!ping.ok && !isBusyPing(ping)) return ping;
  if (now - reading.at > maxAgeMs) return ping;
  return { ...ping, device_status: reading.status };
}

/**
 * `GET /api/printers/{id}/status` (the settings dialog's check) as a ping, so
 * the list shows what the dialog just read. The latency is the last ping's:
 * the status check does not measure one.
 */
export function pingFromStatus(status: PrinterStatus, previous?: Ping): PingResult {
  const device_status = status.device_status ?? null;
  if (status.online) {
    return { printer_id: status.printer_id, ok: true, ms: previous?.ok ? previous.ms : null, error: '', device_status };
  }
  if (status.connection_state === 'busy') {
    return { printer_id: status.printer_id, ok: false, ms: null, error: 'Printer busy; status check skipped', device_status };
  }
  const reason = previous && !previous.ok && !isBusyPing(previous) ? previous.error : '';
  return { printer_id: status.printer_id, ok: false, ms: null, error: reason, device_status };
}

/**
 * Runs `worker` over `items`, at most `limit` at a time. A worker that throws
 * is skipped (it reports its own failure); the rest still run.
 */
export async function runLimited<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next++]!;
      try {
        await worker(item);
      } catch {
        // The worker's own business.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
}
