/**
 * What the Printers page knows before it sends a request, from data it
 * already holds: what blocks a delete, which template a test print will use,
 * which saved calibrations an edit would drop, when a change to or from
 * Brother will be refused, and which typed number the server would refuse.
 * Each mirrors a rule in server/app/api/printers.py or server/app/schemas.py;
 * the server stays the authority, this only moves the news to before the
 * click.
 */
import type { Printer, PrinterProtocol, PrinterUsage } from '@/api/types';

type UsageTemplate = PrinterUsage['templates'][number];
type UsageStation = PrinterUsage['stations'][number];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const PURPOSE: Record<string, string> = { cable_labels: 'cable labels', qr_labels: 'QR labels' };

/** "FloorHub · Nscale — cable labels": one integration project assignment in words. */
export function assignmentLine(entry: PrinterUsage['integrations'][number]): string {
  return `${entry.integration} · ${entry.project} — ${PURPOSE[entry.purpose] ?? entry.purpose}`;
}

// ── delete ──────────────────────────────────────────────────────────────────

export interface DeleteBlockers {
  templates: UsageTemplate[];
  stations: UsageStation[];
  /** Assignment lines, each once. */
  integrations: string[];
  total: number;
}

/**
 * What the server refuses a delete for (409): templates that reach the
 * printer, stations that allow it, integration project assignments.
 */
export function deleteBlockers(usage: PrinterUsage | undefined): DeleteBlockers {
  const templates = usage?.templates ?? [];
  const stations = usage?.stations ?? [];
  const integrations = [...new Set((usage?.integrations ?? []).map(assignmentLine))];
  return { templates, stations, integrations, total: templates.length + stations.length + integrations.length };
}

/** "1 template, 2 stations and 3 integration projects". */
function blockerCounts(blockers: DeleteBlockers): string {
  const parts = [
    blockers.templates.length ? plural(blockers.templates.length, 'template') : '',
    blockers.stations.length ? plural(blockers.stations.length, 'station') : '',
    blockers.integrations.length ? plural(blockers.integrations.length, 'integration project') : '',
  ].filter(Boolean);
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What is said instead of asking, when a delete is known to be refused. */
export function deleteBlocked(printer: Pick<Printer, 'name'>, blockers: DeleteBlockers): { header: string; text: string } {
  const only = blockers.total === 1
    ? blockers.templates.length ? 'that template' : blockers.stations.length ? 'that station' : 'that integration project'
    : 'each of them';
  return {
    header: `Can’t delete ${printer.name} yet`,
    text: `It is still used by ${blockerCounts(blockers)}. Remove it from ${only}, then delete it.`,
  };
}

export interface Question {
  header: string;
  message: string;
  acceptLabel: string;
}

/** The confirmation for a delete nothing is known to block. */
export function deleteQuestion(
  printer: Pick<Printer, 'name' | 'ip' | 'port' | 'material_calibrations'>, usageKnown: boolean,
): Question {
  const skus = Object.keys(printer.material_calibrations ?? {}).sort();
  const lines = [`${printer.name} (${printer.ip}:${printer.port}) will be removed.`];
  if (skus.length === 1) lines.push(`Its saved calibration (${skus[0]}) is deleted with it.`);
  else if (skus.length) lines.push(`Its ${skus.length} saved calibrations (${skus.join(', ')}) are deleted with it.`);
  lines.push('Print history keeps its entries.');
  if (!usageKnown) {
    lines.push('', 'What uses this printer could not be loaded. If a template, a station or an integration still uses it, the server will refuse.');
  }
  return { header: 'Delete printer?', message: lines.join('\n'), acceptLabel: 'Delete printer' };
}

// ── test print ──────────────────────────────────────────────────────────────

export type TestPrintPlan =
  /** Brother: its labels are previewed and sent from QR labels. */
  | { kind: 'qr' }
  /** Usage has not loaded: the server will pick, or refuse. */
  | { kind: 'unknown' }
  | { kind: 'ready'; template: UsageTemplate }
  /** Templates allow the printer, but it is the default printer of none. */
  | { kind: 'not-default'; templates: UsageTemplate[] }
  | { kind: 'no-template' };

/**
 * Which template `POST /api/printers/{id}/test-print` will use: the first
 * template, by id, whose default printer this is. An allowed-only printer
 * has none, although "Used by" lists templates for it.
 */
export function testPrintPlan(printer: Pick<Printer, 'protocol'>, usage: PrinterUsage | undefined): TestPrintPlan {
  if (printer.protocol === 'brother_ql') return { kind: 'qr' };
  if (!usage) return { kind: 'unknown' };
  if (!usage.templates.length) return { kind: 'no-template' };
  const [template] = usage.templates.filter(entry => entry.main).sort((a, b) => a.id - b.id);
  return template ? { kind: 'ready', template } : { kind: 'not-default', templates: usage.templates };
}

/** Asked before a test print: it uses up a real label. */
export function testPrintQuestion(printer: Pick<Printer, 'name'>, plan: TestPrintPlan): Question {
  const what = plan.kind === 'ready'
    ? `${printer.name} will print one real label with the template “${plan.template.name}”.`
    : `${printer.name} will print one real label. The server picks the template whose default printer it is.`;
  return {
    header: 'Print a test label?',
    message: `${what}\nIt is recorded in Print history with the reason TEST PRINTER.`,
    acceptLabel: 'Print test label',
  };
}

/** Why there is nothing to test with, for a plan that is not `ready`. */
export function testPrintBlocked(printer: Pick<Printer, 'name'>, plan: TestPrintPlan): { header: string; text: string } {
  const header = `No test label for ${printer.name} yet`;
  if (plan.kind === 'not-default') {
    return {
      header,
      text: 'A test print uses a template whose default printer is this one. '
        + `${printer.name} is only an allowed printer of the ${plan.templates.length === 1 ? 'template' : 'templates'} below. `
        + 'Make it the default printer of one, or send a calibration label from the template editor.',
    };
  }
  return {
    header,
    text: 'A test print takes the label size from a template. No template reaches it yet: '
      + 'add this printer to a template, as its default printer.',
  };
}

// ── calibrations ────────────────────────────────────────────────────────────

/**
 * The saved calibrations (material SKUs) a save would clear: the server drops
 * them all when the model, the address or the port changes, because they were
 * measured on that hardware.
 */
export function calibrationsAtRisk(
  saved: Pick<Printer, 'model' | 'ip' | 'port' | 'material_calibrations'> | undefined,
  next: Pick<Printer, 'model' | 'ip' | 'port'>,
): string[] {
  if (!saved) return [];
  const skus = Object.keys(saved.material_calibrations ?? {});
  if (!skus.length) return [];
  const changed = saved.model !== next.model || saved.ip !== next.ip || saved.port !== next.port;
  return changed ? skus.sort() : [];
}

export function calibrationWarning(skus: readonly string[]): string {
  if (!skus.length) return '';
  return skus.length === 1
    ? `Saving clears the saved calibration for ${skus[0]}: it was measured for the current model and address.`
    : `Saving clears ${skus.length} saved calibrations (${skus.join(', ')}): they were measured for the current model and address.`;
}

// ── to or from Brother ──────────────────────────────────────────────────────

/**
 * The server refuses to change a printer between Brother (QR labels) and a
 * cable protocol while templates or stations still use it. Empty when the
 * change is free.
 */
export function brotherSwitchWarning(
  saved: PrinterProtocol | undefined, next: PrinterProtocol, usage: PrinterUsage | undefined,
): string {
  if (!saved || !usage || (saved === 'brother_ql') === (next === 'brother_ql')) return '';
  const parts = [
    usage.templates.length ? plural(usage.templates.length, 'template') : '',
    usage.stations.length ? plural(usage.stations.length, 'station') : '',
  ].filter(Boolean);
  if (!parts.length) return '';
  const many = usage.templates.length + usage.stations.length > 1;
  return `This printer is on ${parts.join(' and ')}. Reassign ${many ? 'them' : 'it'} before changing it to or from Brother.`;
}

// ── the number fields of the settings dialog ────────────────────────────────

type NumberFields = Pick<Printer, 'port' | 'snmp_port' | 'qr_label_length_mm'>;
const whole = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/**
 * Why Save must wait for a number the server would refuse (PrinterBase in
 * server/app/schemas.py), in form order; empty when there is none. The
 * fields keep what was typed: a port of 91000 is a slip for 9100, and quietly
 * saving 65535 instead would leave the printer offline with nothing said.
 * `shown` names the sections the form shows for this model; a hidden field
 * is not the admin's to fix.
 */
export function settingsNumberProblem(
  form: { [K in keyof NumberFields]?: number | null },
  shown: { snmp: boolean; qrDefaults: boolean },
): string {
  return numberProblems(form, shown)[0]?.message ?? '';
}

function numberProblems(
  form: { [K in keyof NumberFields]?: number | null },
  shown: { snmp: boolean; qrDefaults: boolean },
): SettingsProblem[] {
  const problems: SettingsProblem[] = [];
  if (!whole(form.port, 1, 65535)) problems.push({ field: 'port', message: 'Enter a port from 1 to 65535.' });
  if (shown.snmp && !whole(form.snmp_port, 1, 65535)) problems.push({ field: 'snmp_port', message: 'Enter an SNMP port from 1 to 65535.' });
  if (shown.qrDefaults && !whole(form.qr_label_length_mm, 30, 200)) {
    problems.push({ field: 'qr_label_length_mm', message: 'Enter a default length from 30 to 200 mm.' });
  }
  return problems;
}

// ── what Save reports ───────────────────────────────────────────────────────

export type SettingsField = 'name' | 'brand' | 'model' | 'protocol' | 'ip' | 'port' | 'snmp_port' | 'qr_label_length_mm';
export interface SettingsProblem {
  field: SettingsField;
  message: string;
}

/**
 * What stops the settings dialog from saving, each against its own field and
 * in form order: the dialog shows each message under its field once Save has
 * been pressed, and moves focus to the first, as every admin dialog reports a
 * missing value. A field that waits for another (the model for the brand) is
 * not reported until it can be filled in.
 */
export function settingsFormProblems(
  form: {
    name: string;
    brand: string | null;
    model: string | null;
    /** The brand, model, protocol and resolution make a combination the server takes. */
    validSelection: boolean;
    ip: string;
  } & { [K in keyof NumberFields]?: number | null },
  shown: { snmp: boolean; qrDefaults: boolean },
): SettingsProblem[] {
  const problems: SettingsProblem[] = [];
  if (!form.name.trim()) problems.push({ field: 'name', message: 'Enter a name.' });
  if (!form.brand) problems.push({ field: 'brand', message: 'Choose a brand.' });
  else if (!form.model) problems.push({ field: 'model', message: 'Choose a printer model.' });
  else if (!form.validSelection) problems.push({ field: 'protocol', message: 'Choose a supported protocol and resolution.' });
  if (!form.ip.trim()) problems.push({ field: 'ip', message: 'Enter the IP address.' });
  return [...problems, ...numberProblems(form, shown)];
}
