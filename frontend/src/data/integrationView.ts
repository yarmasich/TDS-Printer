/**
 * What the Integrations page shows, derived from GET /api/integrations.
 *
 * An integration is one connected system (in practice a FloorHub
 * installation): its scoped keys, and the printers it has assigned to each of
 * its projects. Nothing here talks to the API or to Vue, so the rules that
 * decide what counts as a problem are tested on their own and stay in step
 * with the ones the server uses for the overview (admin_overview.py).
 */
import { lastUsedLabel, parseServerTime, projectTitle, purposeLabel } from './integrationKeys';

export interface IntegrationRule {
  printer_ids: number[];
  default_printer_id: number | null;
}

export interface IntegrationPolicy {
  external_project_id: string;
  external_project_name?: string | null;
  revision: number;
  tds_project_id: number | null;
  cable_labels: IntegrationRule;
  qr_labels: IntegrationRule;
}

export interface IntegrationKey {
  id: number;
  name: string;
  prefix: string;
  enabled: boolean;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
}

export interface IntegrationPrinter {
  id: number;
  name: string;
  purposes: string[];
}

export interface Integration {
  id: string;
  name: string;
  keys: IntegrationKey[];
  policies: IntegrationPolicy[];
  /** Every printer in the system; the server attaches the same list to each integration. */
  printers: IntegrationPrinter[];
}

const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;

// ── health ───────────────────────────────────────────────────────────────────

export type IntegrationState = 'no_key' | 'no_enabled_key' | 'never_used' | 'idle' | 'active';

export interface IntegrationHealth {
  state: IntegrationState;
  /** A StatusChip tone. */
  tone: 'ok' | 'warn' | 'muted';
  label: string;
  /** One line under the name: what is missing, or when it was last heard from. */
  detail: string;
}

/** An integration that has not called for longer than this is idle, not active. */
export const IDLE_AFTER_DAYS = 30;

/** The newest use of any key of the integration, as the server sent it; `null` if none was ever used. */
export function integrationLastUsed(integration: Pick<Integration, 'keys'>): string | null {
  let newest: string | null = null;
  let newestAt = -Infinity;
  for (const key of integration.keys) {
    if (!key.last_used_at) continue;
    const at = parseServerTime(key.last_used_at);
    if (Number.isNaN(at) || at <= newestAt) continue;
    newest = key.last_used_at;
    newestAt = at;
  }
  return newest;
}

/**
 * Can it connect, and is it connecting? Without an enabled key it cannot
 * authenticate at all (the overview raises the same warning). With one, the
 * last use of any key says whether anything is actually calling.
 */
export function integrationHealth(integration: Pick<Integration, 'keys'>, now: number = Date.now()): IntegrationHealth {
  if (!integration.keys.length) {
    return { state: 'no_key', tone: 'warn', label: 'No key yet', detail: 'It can’t connect until a key is created.' };
  }
  if (!integration.keys.some(key => key.enabled)) {
    return { state: 'no_enabled_key', tone: 'warn', label: 'No enabled key', detail: 'It can’t connect until a key is enabled.' };
  }
  const lastUsed = integrationLastUsed(integration);
  if (!lastUsed) {
    return { state: 'never_used', tone: 'muted', label: 'Never used', detail: 'A key is enabled, but no request has arrived yet.' };
  }
  const idle = now - parseServerTime(lastUsed) > IDLE_AFTER_DAYS * 86_400_000;
  return idle
    ? { state: 'idle', tone: 'muted', label: 'Idle', detail: lastUsedLabel(lastUsed, now) }
    : { state: 'active', tone: 'ok', label: 'Active', detail: lastUsedLabel(lastUsed, now) };
}

/** "2 keys, 1 enabled · 4 projects": the size of an integration in one line. */
export function integrationFacts(integration: Pick<Integration, 'keys' | 'policies'>): string {
  const keys = integration.keys.length;
  const enabled = integration.keys.filter(key => key.enabled).length;
  const keyPart = !keys
    ? 'No keys'
    : enabled === keys
      ? plural(keys, 'key')
      : `${plural(keys, 'key')}, ${enabled ? enabled.toLocaleString('en-US') : 'none'} enabled`;
  const projects = integration.policies.length;
  return `${keyPart} · ${projects ? plural(projects, 'project') : 'No projects'}`;
}

/** "2 projects not linked", or nothing when every project is linked to a TDS project. */
export function unlinkedNote(integration: Pick<Integration, 'policies'>): string {
  const unlinked = integration.policies.filter(policy => policy.tds_project_id === null).length;
  return unlinked ? `${plural(unlinked, 'project')} not linked` : '';
}

// ── project assignments ──────────────────────────────────────────────────────

export interface AssignmentPrinter {
  id: number;
  name: string;
  /** False when the printer list does not have it: shown by number, without a link. */
  known: boolean;
  isDefault: boolean;
}

export interface AssignmentRow {
  /** The project's id in the integration's own system. */
  id: string;
  /** The project's name in that system, or "FloorHub project <id>" when it sent none. Searched. */
  title: string;
  /** The title without the id, for a row that prints the id on a line of its own. */
  heading: string;
  /** The id when the title is a real name; `null` when the title already holds it. */
  externalId: string | null;
  revision: number;
  /** The TDS project its cable labels come from; `null` when it is not linked. */
  project: { id: number; name: string; known: boolean } | null;
  cable: AssignmentPrinter[];
  qr: AssignmentPrinter[];
  /** Not linked to a TDS project: cable label requests are refused (binding_missing). */
  unbound: boolean;
  /** Cable printers but no default: a request that names no printer is refused (default_missing). */
  noCableDefault: boolean;
}

export type AssignmentFilter = 'all' | 'unbound' | 'no_default';

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function rulePrinters(rule: IntegrationRule, printers: ReadonlyMap<number, IntegrationPrinter>): AssignmentPrinter[] {
  return rule.printer_ids
    .map(id => {
      const printer = printers.get(id);
      return { id, name: printer?.name ?? `Printer #${id}`, known: printer !== undefined, isDefault: id === rule.default_printer_id };
    })
    // The default first, the rest by name.
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || byName.compare(a.name, b.name));
}

/**
 * One row per project the integration has a policy for, named projects first
 * and by name (the server sends them in no order).
 */
export function assignmentRows(
  integration: Pick<Integration, 'policies' | 'printers'>,
  projects: readonly { id: number; name: string }[],
): AssignmentRow[] {
  const printers = new Map(integration.printers.map(printer => [printer.id, printer]));
  const projectNames = new Map(projects.map(project => [project.id, project.name]));
  return integration.policies
    .map((policy): AssignmentRow => {
      const { title, id: externalId } = projectTitle(policy);
      const projectId = policy.tds_project_id;
      const projectName = projectId === null ? undefined : projectNames.get(projectId);
      const id = policy.external_project_id;
      const bare = externalId === null && title.endsWith(id) ? title.slice(0, -id.length).trim() : '';
      return {
        id,
        title,
        heading: bare || title,
        externalId,
        revision: policy.revision,
        project: projectId === null
          ? null
          : { id: projectId, name: projectName ?? `Project #${projectId}`, known: projectName !== undefined },
        cable: rulePrinters(policy.cable_labels, printers),
        qr: rulePrinters(policy.qr_labels, printers),
        unbound: projectId === null,
        // A project without cable printers (QR only) has nothing to default to.
        noCableDefault: policy.cable_labels.default_printer_id === null && policy.cable_labels.printer_ids.length > 0,
      };
    })
    .sort((a, b) =>
      Number(a.externalId === null) - Number(b.externalId === null)
      || byName.compare(a.title, b.title)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function assignmentCounts(rows: readonly AssignmentRow[]): Record<AssignmentFilter, number> {
  return {
    all: rows.length,
    unbound: rows.filter(row => row.unbound).length,
    no_default: rows.filter(row => row.noCableDefault).length,
  };
}

/** Rows that pass the filter and contain every word of the query (project, its id, TDS project, printers). */
export function filterAssignments(rows: readonly AssignmentRow[], query: string, filter: AssignmentFilter): AssignmentRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    if (filter === 'unbound' && !row.unbound) return false;
    if (filter === 'no_default' && !row.noCableDefault) return false;
    if (!words.length) return true;
    const text = [row.title, row.id, row.project?.name ?? '', ...row.cable.map(p => p.name), ...row.qr.map(p => p.name)]
      .join('\n').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

// ── printers ─────────────────────────────────────────────────────────────────

export interface PrinterPurposeGroup {
  purpose: 'cable_labels' | 'qr_labels' | 'none';
  label: string;
  printers: IntegrationPrinter[];
}

/** The system's printers by what an integration may be given them for; empty groups are left out. */
export function printersByPurpose(printers: readonly IntegrationPrinter[]): PrinterPurposeGroup[] {
  const groups: PrinterPurposeGroup[] = [
    { purpose: 'cable_labels', label: purposeLabel(['cable_labels']), printers: printers.filter(p => p.purposes.includes('cable_labels')) },
    { purpose: 'qr_labels', label: purposeLabel(['qr_labels']), printers: printers.filter(p => p.purposes.includes('qr_labels')) },
    {
      purpose: 'none', label: purposeLabel([]),
      printers: printers.filter(p => !p.purposes.includes('cable_labels') && !p.purposes.includes('qr_labels')),
    },
  ];
  return groups.filter(group => group.printers.length);
}

// ── the list after a change ──────────────────────────────────────────────────
// The answer to a create, enable, disable or revoke is applied to the list in
// hand before it is read again, so the page tells the truth even when that
// second read fails. None of these change the list they are given.

/** The selected integration after a reload: the same one while it exists, otherwise the first. */
export function pickSelection(list: readonly { id: string }[], current: string): string {
  return list.some(item => item.id === current) ? current : (list[0]?.id ?? '');
}

/** Adds a just-created integration where the server would list it (by name). */
export function withIntegration(list: readonly Integration[], added: { id: string; name: string }): Integration[] {
  if (list.some(item => item.id === added.id)) return [...list];
  const created: Integration = { id: added.id, name: added.name, keys: [], policies: [], printers: list[0]?.printers ?? [] };
  return [...list, created].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Adds a just-created key to its integration, newest first as the server lists them. */
export function withKey(list: readonly Integration[], integrationId: string, key: IntegrationKey): Integration[] {
  return list.map(item =>
    item.id === integrationId && !item.keys.some(existing => existing.id === key.id)
      ? { ...item, keys: [key, ...item.keys] }
      : item);
}

export function withKeyEnabled(list: readonly Integration[], keyId: number, enabled: boolean): Integration[] {
  return list.map(item =>
    item.keys.some(key => key.id === keyId)
      ? { ...item, keys: item.keys.map(key => (key.id === keyId ? { ...key, enabled } : key)) }
      : item);
}

export function withoutKey(list: readonly Integration[], keyId: number): Integration[] {
  return list.map(item =>
    item.keys.some(key => key.id === keyId) ? { ...item, keys: item.keys.filter(key => key.id !== keyId) } : item);
}
