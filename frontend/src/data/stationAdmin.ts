/**
 * The logic of Admin → Stations, with no Vue and no DOM in it: finding a
 * station in the list, the create/edit form and the exact request it sends,
 * what a save does to the workstation, and the words that report it.
 *
 * The request shape is a contract with the server: `StationCreate` and
 * `StationPatch` reject unknown keys, `printer_ids` may not be empty, and a
 * password or `enabled: false` in a PATCH signs the station out.
 */
import type { PingResult, Project } from '@/api/types';
import type { AdminTarget } from '@/data/adminNav';
import type { Station } from '@/stores/stationAuth';
import { pillFor, warningSuffix } from './printerPill';

// ── finding a station ───────────────────────────────────────────────────────

/**
 * `attention`: enabled, and it cannot print some of its disciplines or asks
 * which printer to use (the page works that out from the printers' usage and
 * passes the ids in). `limited`: may work on some projects only.
 */
export type StationStatusFilter = 'all' | 'attention' | 'disabled' | 'limited';

const STATUS_FILTERS: readonly StationStatusFilter[] = ['all', 'attention', 'disabled', 'limited'];

const isLimited = (station: Station) => (station.projects?.length ?? 0) > 0;

function matchesStatus(station: Station, status: StationStatusFilter, attention: ReadonlySet<number> | undefined): boolean {
  switch (status) {
    case 'attention': return attention?.has(station.id) ?? false;
    case 'disabled': return !station.enabled;
    case 'limited': return isLimited(station);
    default: return true;
  }
}

/** Everything the search box reads for one station, lower case. */
function haystack(station: Station): string {
  return [
    station.display_name,
    station.username,
    ...station.allowed_printers.map(printer => printer.name),
    ...(station.projects ?? []).map(project => project.name),
  ].join('\n').toLowerCase();
}

/**
 * The stations the toolbar leaves on screen, in the order given. Every word of
 * the query has to appear in the station's name, username, printers or projects.
 */
export function filterStations<T extends Station>(
  stations: readonly T[],
  query: string,
  status: StationStatusFilter,
  attention?: ReadonlySet<number>,
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return stations.filter(station => {
    if (!matchesStatus(station, status, attention)) return false;
    if (!words.length) return true;
    const text = haystack(station);
    return words.every(word => text.includes(word));
  });
}

/** The counts on the filter buttons: of all stations, whatever is typed in the search. */
export function stationCounts(stations: readonly Station[], attention?: ReadonlySet<number>): Record<StationStatusFilter, number> {
  const counts = { all: stations.length, attention: 0, disabled: 0, limited: 0 };
  for (const station of stations) {
    if (attention?.has(station.id)) counts.attention++;
    if (!station.enabled) counts.disabled++;
    if (isLimited(station)) counts.limited++;
  }
  return counts;
}

/**
 * Filters asked for by a link into the page (`#stations?printer=7`,
 * `?project=2`, `?status=attention`, `?q=desk`). A printer or project becomes
 * its name in the search box, so the filter is visible and can be cleared like
 * anything else typed there. Values that mean nothing are ignored.
 */
export function filtersFromParams(
  params: AdminTarget['params'],
  printers: readonly { id: number; name: string }[],
  projects: readonly { id: number; name: string }[],
): { query?: string; status?: StationStatusFilter } {
  const out: { query?: string; status?: StationStatusFilter } = {};
  const text = (name: string) => String(params?.[name] ?? '').trim();
  const named = (list: readonly { id: number; name: string }[], id: string) =>
    (id ? list.find(item => String(item.id) === id)?.name : undefined);
  const query = text('q') || named(printers, text('printer')) || named(projects, text('project'));
  if (query) out.query = query;
  const status = text('status') as StationStatusFilter;
  if (STATUS_FILTERS.includes(status)) out.status = status;
  return out;
}

// ── the form and the request it sends ───────────────────────────────────────

export interface StationForm {
  username: string;
  display_name: string;
  /** Blank while editing means "keep the current password". */
  password: string;
  printer_ids: number[];
  /** Empty: every project. */
  project_ids: number[];
  /** `null`: the operator chooses when a template allows several of the station's printers. */
  default_printer_id: number | null;
  enabled: boolean;
}

export function emptyStationForm(): StationForm {
  return { username: '', display_name: '', password: '', printer_ids: [], project_ids: [], default_printer_id: null, enabled: true };
}

/** The form for editing `station`. The password is never known, so it starts blank. */
export function stationForm(station: Station): StationForm {
  return {
    username: station.username,
    display_name: station.display_name,
    password: '',
    printer_ids: station.allowed_printers.map(printer => printer.id),
    project_ids: (station.projects ?? []).map(project => project.id),
    default_printer_id: station.default_printer_id,
    enabled: station.enabled,
  };
}

/** The default printer survives a change of the allowed printers only while it is still one of them. */
export function keepDefaultPrinter(defaultId: number | null, printerIds: readonly number[]): number | null {
  return defaultId !== null && printerIds.includes(defaultId) ? defaultId : null;
}

export interface StationBody {
  username: string;
  display_name: string;
  printer_ids: number[];
  project_ids: number[];
  default_printer_id: number | null;
  enabled: boolean;
  password?: string;
}

/** The body of POST /api/stations and PATCH /api/stations/{id}: these keys and no others. */
export function stationBody(form: StationForm): StationBody {
  return {
    username: form.username.trim(),
    display_name: form.display_name.trim(),
    printer_ids: form.printer_ids,
    project_ids: form.project_ids,
    default_printer_id: keepDefaultPrinter(form.default_printer_id, form.printer_ids),
    enabled: form.enabled,
    ...(form.password ? { password: form.password } : {}),
  };
}

export interface StationFormProblems {
  display_name?: string;
  username?: string;
  password?: string;
  printers?: string;
}

/**
 * What keeps the form from being sent, one message per field, said under the
 * field as every admin dialog says it. The form is `novalidate`, so these are
 * the only checks before the server's: an empty field, a name of spaces, a
 * short password, no printer chosen.
 */
export function stationFormProblems(form: StationForm, editing: boolean): StationFormProblems {
  const problems: StationFormProblems = {};
  if (!form.display_name.trim()) problems.display_name = 'Enter a name for the station.';
  if (!form.username.trim()) problems.username = 'Enter a username.';
  if (!form.password) {
    if (!editing) problems.password = 'Enter a password of at least 8 characters.';
  } else if (form.password.length < 8) {
    problems.password = 'Use at least 8 characters.';
  }
  if (!form.printer_ids.length) problems.printers = 'Select at least one printer.';
  return problems;
}

export function stationFormChanged(start: StationForm, form: StationForm): boolean {
  return JSON.stringify(start) !== JSON.stringify(form);
}

// ── what saving does to the workstation ─────────────────────────────────────

/**
 * Shown beside Save while editing: a new password or switching the station
 * off revokes its session at once, so the workstation is signed out in the
 * middle of whatever it is doing. Empty when the save signs nobody out.
 */
export function signOutWarning(before: Station | null, form: StationForm): string {
  if (!before || !before.enabled) return '';
  if (!form.enabled) return 'Saving signs this station out at once, and it cannot sign in again until it is enabled.';
  if (form.password) return 'Saving signs this station out at once. It has to sign in again with the new password.';
  return '';
}

export interface StationOutcome {
  summary: string;
  detail: string;
}

/** The toast after a successful save, in the words of what actually happened. */
export function saveOutcome(result: {
  /** `null` for a station that was just created. */
  before: Station | null;
  saved: Station;
  passwordChanged: boolean;
  /** It was the first station: the install now requires station sign-in. */
  first: boolean;
}): StationOutcome {
  const { before, saved, passwordChanged, first } = result;
  const name = saved.display_name;
  if (!before) {
    const signIn = saved.enabled
      ? `Sign in on the workstation as ${saved.username} with the password you set.`
      : `It is disabled, so ${saved.username} cannot sign in until you enable it.`;
    return {
      summary: 'Station created',
      detail: first ? `Print and Kiosk now ask every workstation to sign in. ${signIn}` : signIn,
    };
  }
  if (before.enabled && !saved.enabled) {
    return { summary: 'Station disabled', detail: `${name} was signed out and cannot sign in until it is enabled again.` };
  }
  if (!before.enabled && saved.enabled) {
    return {
      summary: 'Station enabled',
      detail: `${name} can sign in again with its username and ${passwordChanged ? 'the new password' : 'password'}.`,
    };
  }
  if (passwordChanged && saved.enabled) {
    return { summary: 'Password changed', detail: `${name} was signed out. Sign in again on the workstation with the new password.` };
  }
  return { summary: 'Station saved', detail: `Printer and project changes apply to ${name} on its next request.` };
}

/** The toast after the row's Disable / Enable switch; `saved` is the station as it is now. */
export function toggleOutcome(saved: Station): StationOutcome {
  return saveOutcome({ before: { ...saved, enabled: !saved.enabled }, saved, passwordChanged: false, first: false });
}

// ── deleting a station ──────────────────────────────────────────────────────
// DELETE /api/stations/{id}: its tokens stop working, its waiting cart rows go,
// its print history keeps the name with the id cleared. Refused (409, with a
// sentence) while one of its print jobs is running; 404 once it is gone.

const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/**
 * Why a station cannot be deleted, or null. The last station stays: without
 * one, Print and Kiosk open on any workstation without a sign-in (owner,
 * 2026-12-05). The server refuses it with the same sentence (409). `all` is
 * every station, not only the ones the filters leave on screen.
 */
export function deleteBlocked(all: readonly Pick<Station, 'id'>[], station: Pick<Station, 'id'>): string | null {
  return all.some(other => other.id !== station.id)
    ? null
    : "Can't delete the last station: Print and Kiosk would open without sign-in. Add another station first.";
}

/** The red question before a delete. */
export function deleteQuestion(station: Station): { header: string; message: string; acceptLabel: string } {
  const name = station.display_name;
  return {
    header: `Delete station “${name}”?`,
    message:
      `Tablets signed in as ${station.username} are signed out at their next action and cannot sign in again.\n\n` +
      `Its print history stays in History under the name ${name}. Any labels waiting in its batches are removed.`,
    acceptLabel: 'Delete station',
  };
}

/** The toast after a delete. */
export function deleteOutcome(station: Station): StationOutcome {
  return {
    summary: `Station “${station.display_name}” deleted`,
    detail: 'Its print history stays under its name.',
  };
}

/**
 * The toast when a delete did not go through. The server's sentence says why
 * (a print job of the station is running); a 404 means it is already gone;
 * without an HTTP status the request may or may not have arrived, so the page
 * reads the list again and the list says which.
 */
export function deleteFailure(station: Station, error: unknown): StationOutcome & { severity: 'warn' | 'error' } {
  const name = station.display_name;
  const status = typeof (error as { status?: unknown } | null)?.status === 'number' ? (error as { status: number }).status : null;
  if (status === 404) {
    return {
      severity: 'warn',
      summary: `Station “${name}” was already deleted`,
      detail: 'It was deleted elsewhere, perhaps in another tab. The list is up to date.',
    };
  }
  if (status === null) {
    return {
      severity: 'error',
      summary: `No answer about station “${name}”`,
      detail: 'The server did not answer. The list is read again: if the station is still in it, it was not deleted.',
    };
  }
  return {
    severity: 'error',
    summary: `Station “${name}” was not deleted`,
    detail: sentence(error instanceof Error ? error.message : String(error)),
  };
}

// ── small helpers ───────────────────────────────────────────────────────────

/** No i, l, o, 0 or 1: the password is read off this screen and typed on a tablet. */
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
/** Bytes at or above this would make the first letters likelier; they are drawn again. */
const UNBIASED_BELOW = 256 - (256 % PASSWORD_ALPHABET.length);

/**
 * A password that is easy to retype: three groups of four, about 59 bits.
 * `nextByte` returns a uniformly random integer from 0 to 255 (in the browser,
 * from `crypto.getRandomValues`).
 */
export function generatePassword(nextByte: () => number): string {
  const letters: string[] = [];
  while (letters.length < 12) {
    const byte = nextByte();
    if (byte >= 0 && byte < UNBIASED_BELOW) letters.push(PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length]!);
  }
  return [0, 4, 8].map(start => letters.slice(start, start + 4).join('')).join('-');
}

export interface PrinterLed {
  tone: 'ok' | 'warn' | 'bad' | 'idle';
  /** The state in words: "Ready", "Offline", "Cover open", "Not checked". */
  label: string;
  /** Working on something right now: being checked, or printing. */
  pulse: boolean;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A printer's LED from its last ping, in the same words and colours as the
 * Overview wall (both read `pillFor`): `undefined` not checked yet, `null`
 * being checked.
 */
export function printerLed(ping: PingResult | null | undefined): PrinterLed {
  const pill = pillFor(ping);
  switch (pill.tone) {
    case 'muted': return { tone: 'idle', label: 'Not checked', pulse: false };
    case 'checking': return { tone: 'idle', label: 'Checking…', pulse: true };
    case 'danger': return { tone: 'bad', label: capitalise(pill.label), pulse: false };
    case 'warn': return {
      // Busy and printing are a printer doing its job; only low supplies turn the LED amber.
      tone: warningSuffix(ping?.device_status?.warnings) ? 'warn' : 'ok',
      label: capitalise(pill.label),
      pulse: /^(busy|printing)/i.test(pill.label),
    };
    default: return { tone: 'ok', label: ping?.device_status?.state === 'ready' ? 'Ready' : 'Online', pulse: false };
  }
}

/**
 * The options of the Projects picker: the catalogue, plus any project the
 * station already has that the catalogue did not return. Without those the
 * picker would show a blank chip and "select all" would silently drop them.
 */
export function projectOptions(
  catalogue: readonly Pick<Project, 'id' | 'name'>[],
  station: Station | null,
): { id: number; name: string }[] {
  const options = catalogue.map(project => ({ id: project.id, name: project.name }));
  const known = new Set(options.map(option => option.id));
  for (const project of station?.projects ?? []) {
    if (!known.has(project.id)) options.push({ id: project.id, name: project.name });
  }
  return options;
}
