/**
 * What a station can actually print, worked out in the admin instead of being
 * discovered at the workstation as "No template printer is allowed on this
 * station" or "Choose a printer when printing the cart".
 *
 * A discipline prints through its template, and a template names the printers
 * it may use. A station prints a discipline on the printers the two have in
 * common (server: station_routing.select_printer):
 *   none     the print is refused;
 *   one      it goes there;
 *   several  it goes to the station's default printer if that is one of them,
 *            otherwise the operator is asked each time.
 *
 * Read from GET /api/printers/usage, which lists per printer the disciplines
 * whose template reaches it. It names projects, not ids; project names are
 * unique, so a station's project list is matched by name.
 */
import type { PrinterUsage } from '@/api/types';
import type { Station } from '@/stores/stationAuth';

export type CoverageDiscipline = PrinterUsage['disciplines'][number];

export interface StationCoverage {
  /** Disciplines with a template in the projects the station may open. */
  total: number;
  /** Of those, the ones that go to a printer without a question. */
  printable: number;
  /** Print, but the operator has to choose the printer every time. */
  asks: CoverageDiscipline[];
  /** Cannot print on this station at all. */
  blocked: CoverageDiscipline[];
}

const byPlace = (a: CoverageDiscipline, b: CoverageDiscipline) =>
  a.project.localeCompare(b.project) || a.hall.localeCompare(b.hall) || a.name.localeCompare(b.name) || a.id - b.id;

export function stationCoverage(station: Station, usage: readonly PrinterUsage[]): StationCoverage {
  // Each discipline once, with every printer its template may use.
  const disciplines = new Map<number, { discipline: CoverageDiscipline; printers: Set<number> }>();
  for (const entry of usage) {
    for (const discipline of entry.disciplines) {
      const known = disciplines.get(discipline.id);
      if (known) known.printers.add(entry.printer_id);
      else disciplines.set(discipline.id, { discipline, printers: new Set([entry.printer_id]) });
    }
  }

  const projects = new Set((station.projects ?? []).map(project => project.name));
  const allowed = station.allowed_printers.map(printer => printer.id);
  const coverage: StationCoverage = { total: 0, printable: 0, asks: [], blocked: [] };
  for (const { discipline, printers } of disciplines.values()) {
    if (projects.size && !projects.has(discipline.project)) continue;
    coverage.total++;
    const eligible = allowed.filter(id => printers.has(id));
    if (!eligible.length) coverage.blocked.push(discipline);
    else if (eligible.length === 1 || eligible.includes(station.default_printer_id ?? NaN)) coverage.printable++;
    else coverage.asks.push(discipline);
  }
  coverage.asks.sort(byPlace);
  coverage.blocked.sort(byPlace);
  return coverage;
}

/**
 * True for a station someone should look at: it is in use, and it either
 * cannot print some of its disciplines or makes the operator pick a printer.
 */
export function needsAttention(station: Station, coverage: StationCoverage | undefined): boolean {
  return Boolean(station.enabled && coverage && (coverage.blocked.length || coverage.asks.length));
}

/** One line for the station's row: how much of its work it can print. */
export function coverageLine(coverage: StationCoverage): string {
  const { total } = coverage;
  if (!total) return 'No disciplines with a template yet';
  const prints = total - coverage.blocked.length;
  if (prints === total) return total === 1 ? 'Prints 1 discipline' : `Prints all ${total} disciplines`;
  return `Prints ${prints || 'none'} of ${total} discipline${total === 1 ? '' : 's'}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The line that opens a station's list of gaps; empty when it has none.
 * What cannot print comes first: that one stops the work.
 */
export function gapSummary(coverage: StationCoverage): string {
  const parts: string[] = [];
  if (coverage.blocked.length) parts.push(`${plural(coverage.blocked.length, 'discipline')} cannot print on this station`);
  if (coverage.asks.length) {
    parts.push(`${parts.length ? 'operators' : 'Operators'} choose the printer for ${plural(coverage.asks.length, 'discipline')}`);
  }
  return parts.join(' · ');
}

export interface CoverageGroup {
  template: string;
  /** For a link to the template; `null` when no printer's usage names it. */
  templateId: number | null;
  /** Every printer the template may print on. */
  printers: { id: number; name: string }[];
  disciplines: CoverageDiscipline[];
}

/**
 * The same disciplines by template, in template order: a gap is fixed per
 * template (allow one of its printers on the station, or add one of the
 * station's printers to the template), not per discipline.
 */
export function coverageGroups(disciplines: readonly CoverageDiscipline[], usage: readonly PrinterUsage[]): CoverageGroup[] {
  const groups = new Map<string, CoverageGroup>();
  for (const discipline of disciplines) {
    let group = groups.get(discipline.template);
    if (!group) {
      const on = usage.filter(entry => entry.templates.some(template => template.name === discipline.template));
      group = {
        template: discipline.template,
        templateId: on[0]?.templates.find(template => template.name === discipline.template)?.id ?? null,
        printers: on.map(entry => ({ id: entry.printer_id, name: entry.printer_name })),
        disciplines: [],
      };
      groups.set(discipline.template, group);
    }
    group.disciplines.push(discipline);
  }
  return [...groups.values()].sort((a, b) => a.template.localeCompare(b.template));
}

/** "WS1", "WS1 and XAI", "WS1, XAI and Kiosk". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
