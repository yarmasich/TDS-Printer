/**
 * The Templates list as data: what each row shows, how the list is searched
 * and filtered, and what the delete question says. No Vue and no DOM, so the
 * section, its table and the tests read the same answers.
 */
import type { DataHall, Discipline, Printer, Project, Template } from '@/api/types';
import { pageSizeRepair } from './templateGeometry';

/** One discipline that prints with a template. `place` is "Project › Hall". */
export interface TemplateUse {
  id: number;
  name: string;
  place: string;
}

export interface TemplateRowPrinter {
  id: number;
  name: string;
  /** In the template's list but no longer among the printers. */
  missing: boolean;
  /** The template's own printer: where a print goes unless a station says otherwise. */
  isDefault: boolean;
}

export interface TemplateRow {
  template: Template;
  printers: TemplateRowPrinter[];
  /** "108.4 × 54.0 mm": the raster the printer receives, at the 300 dpi design grid. */
  size: string;
  /** "Microsoft Sans Serif Bold · 6 pt". */
  font: string;
  /** `null` when the disciplines could not be read: unknown, not unused. */
  uses: TemplateUse[] | null;
  /** What an admin should fix; empty when the template is fine. */
  issues: string[];
}

export type TemplateFilter = 'all' | 'used' | 'unused' | 'attention';

/** The printers a template may print on, as printing itself resolves them. */
export function templatePrinterIds(t: Pick<Template, 'printer_id' | 'printer_ids'>): number[] {
  return t.printer_ids?.length ? t.printer_ids : [t.printer_id];
}

const mm = (pixels: number) => (pixels * 25.4 / 300).toFixed(1);

export function templateSize(t: Pick<Template, 'bytes_per_row' | 'height'>): string {
  return `${mm(t.bytes_per_row * 8)} × ${mm(t.height)} mm`;
}

export function fontSummary(t: Pick<Template, 'font_name' | 'font_style' | 'left_pt' | 'right_pt' | 'auto_fit'>): string {
  const sizes = t.left_pt === t.right_pt ? `${t.left_pt}` : `${t.left_pt} / ${t.right_pt}`;
  return `${t.font_name} ${t.font_style} · ${t.auto_fit ? `up to ${sizes} pt, auto-fit` : `${sizes} pt`}`;
}

type UsedDiscipline = Pick<Discipline, 'id' | 'name' | 'template_id' | 'data_hall_id' | 'data_hall_name'>;

/**
 * Disciplines by the template they print with, in the order given (the
 * server sorts by hall, then name). Halls and projects only improve the
 * place label; without them it is the hall name the discipline carries.
 */
export function templateUses(
  disciplines: readonly UsedDiscipline[],
  halls: readonly DataHall[],
  projects: readonly Pick<Project, 'id' | 'name'>[],
): Map<number, TemplateUse[]> {
  const projectName = new Map(projects.map(p => [p.id, p.name]));
  const hallById = new Map(halls.map(h => [h.id, h]));
  const out = new Map<number, TemplateUse[]>();
  for (const d of disciplines) {
    if (d.template_id === null || d.template_id === undefined) continue;
    const hall = hallById.get(d.data_hall_id);
    const project = hall ? projectName.get(hall.project_id) : undefined;
    const hallName = hall?.name ?? d.data_hall_name;
    const use = { id: d.id, name: d.name, place: project ? `${project} › ${hallName}` : hallName };
    const list = out.get(d.template_id);
    if (list) list.push(use);
    else out.set(d.template_id, [use]);
  }
  return out;
}

/**
 * `printers` is `null` while the printer list is unknown (it failed to load):
 * names fall back to "Printer #id" and nothing is reported missing.
 * `uses` is `null` while usage is unknown.
 */
export function templateRows(
  templates: readonly Template[],
  printers: readonly Pick<Printer, 'id' | 'name'>[] | null,
  uses: ReadonlyMap<number, TemplateUse[]> | null,
): TemplateRow[] {
  const names = new Map((printers ?? []).map(p => [p.id, p.name]));
  return templates.map((template) => {
    const rowPrinters = templatePrinterIds(template).map(id => ({
      id,
      name: names.get(id) ?? `Printer #${id}`,
      missing: printers !== null && !names.has(id),
      isDefault: id === template.printer_id,
    }));
    const issues: string[] = [];
    if (pageSizeRepair(template)) issues.push('Text areas exceed the page');
    for (const p of rowPrinters) if (p.missing) issues.push(`${p.name} no longer exists`);
    return {
      template,
      printers: rowPrinters,
      size: templateSize(template),
      font: fontSummary(template),
      uses: uses ? uses.get(template.id) ?? [] : null,
      issues,
    };
  });
}

export function usesSummary(uses: readonly TemplateUse[] | null): string {
  if (uses === null) return 'Unknown';
  if (!uses.length) return 'Not used';
  return `${uses.length} discipline${uses.length === 1 ? '' : 's'}`;
}

const matchesFilter = (row: TemplateRow, filter: TemplateFilter): boolean =>
  filter === 'used' ? !!row.uses?.length
  : filter === 'unused' ? row.uses !== null && row.uses.length === 0
  : filter === 'attention' ? row.issues.length > 0
  : true;

/** Every word of the query must appear somewhere in what the row shows. */
export function filterTemplateRows(rows: readonly TemplateRow[], query: string, filter: TemplateFilter): TemplateRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (!matchesFilter(row, filter)) return false;
    if (!words.length) return true;
    const haystack = [
      row.template.name, row.template.material_sku, row.font,
      ...row.printers.map(p => p.name),
      ...(row.uses ?? []).flatMap(u => [u.name, u.place]),
    ].join('\n').toLowerCase();
    return words.every(word => haystack.includes(word));
  });
}

export function templateFilterCounts(rows: readonly TemplateRow[]): Record<TemplateFilter, number> {
  const count = (filter: TemplateFilter) => rows.filter(row => matchesFilter(row, filter)).length;
  return { all: rows.length, used: count('used'), unused: count('unused'), attention: count('attention') };
}

export type DeleteQuestion =
  | { blocked: false; header: string; message: string; acceptLabel: string }
  | { blocked: true; header: string; message: string; uses: TemplateUse[] };

/**
 * What to ask before deleting. The server refuses to delete a template a
 * discipline still prints with, so that case is stopped here, with the
 * disciplines named, instead of failing after the admin confirmed.
 */
export function deleteQuestion(row: Pick<TemplateRow, 'template' | 'uses'>): DeleteQuestion {
  const name = `“${row.template.name}”`;
  if (row.uses?.length) {
    const n = row.uses.length;
    return {
      blocked: true,
      header: 'Template is in use',
      message: `${name} prints ${n} discipline${n === 1 ? '' : 's'}. Give ${n === 1 ? 'it' : 'them'} another template in Projects, then delete it.`,
      uses: [...row.uses],
    };
  }
  return {
    blocked: false,
    header: 'Delete template?',
    message: row.uses === null
      ? `${name} will be deleted.\nWhether a discipline still uses it could not be checked; the server refuses the delete if one does.`
      : `${name} is not used by any discipline.\nPrinters and their saved calibrations are not affected. Print history is kept.`,
    acceptLabel: 'Delete template',
  };
}

/** What a link to one template (`#templates/<id>`) does next. */
export type TemplateTargetStep =
  /** A read of the list is on its way: act on it when it answers. */
  | { step: 'wait' }
  /** The editor already shows this template. */
  | { step: 'skip' }
  /** Open the editor on this row. */
  | { step: 'open'; template: Template }
  /** Not in the list: ask the server for the one row. */
  | { step: 'fetch'; id: number }
  /** Not an id a template can have. */
  | { step: 'missing' };

/**
 * `held` is the list on screen, `listPending` whether a read of it is still
 * on its way, `editingId` the template an open editor shows (`null` when
 * none is open, or a new draft is).
 *
 * While a read is on its way the link waits, even for a row it holds:
 * arriving by link starts that read, and the held row is the one from the
 * last visit. A template is label geometry; an editor filled from an old row
 * would save the old values back over a change made elsewhere since.
 */
export function templateTargetStep(
  id: number,
  held: readonly Template[],
  state: { listPending: boolean; editingId: number | null },
): TemplateTargetStep {
  if (state.listPending) return { step: 'wait' };
  const template = held.find(t => t.id === id);
  if (state.editingId === id) return { step: 'skip' };
  if (template) return { step: 'open', template };
  return Number.isInteger(id) ? { step: 'fetch', id } : { step: 'missing' };
}
