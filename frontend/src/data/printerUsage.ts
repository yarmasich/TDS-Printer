import type { PrinterProtocol, PrinterUsage } from '@/api/types';

/** Up to two names, or a count once a list stops fitting on one line. */
function few(names: string[], noun: string): string {
  return names.length <= 2 ? names.join(', ') : `${names.length} ${noun}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The two-line "Used by" cell: what prints on the printer, then who may
 * send to it. Cable printers reach Print and Kiosk only through a template,
 * so one without a template is flagged; QR printers have no templates. */
export function usageSummary(
  u: PrinterUsage | undefined, protocol: PrinterProtocol,
): { lines: string[]; warning: string } {
  if (!u) return { lines: [], warning: '' };
  const lines: string[] = [];
  let warning = '';
  if (u.templates.length) {
    const projects = [...new Set(u.disciplines.map((d) => d.project))];
    const disciplines = u.disciplines.length
      ? `${plural(u.disciplines.length, 'discipline')} (${few(projects, 'projects')})`
      : 'no disciplines';
    lines.push(`${few(u.templates.map((t) => t.name), 'templates')} · ${disciplines}`);
  } else if (protocol !== 'brother_ql') {
    warning = "No template — Print and Kiosk can't use it";
  }
  const who: string[] = [];
  if (u.stations.length) {
    const names = u.stations.map((s) => s.name);
    who.push(names.length === 1 ? `Station ${names[0]}` : names.length === 2 ? `Stations ${names.join(', ')}` : `${names.length} stations`);
  }
  who.push(...new Set(u.integrations.map((i) => i.integration)));
  if (who.length) lines.push(who.join(' · '));
  return { lines, warning };
}

/** Disciplines grouped as "Project › Hall", keeping the server's order. */
export function disciplinePlaces(u: PrinterUsage): { place: string; names: string[] }[] {
  const out: { place: string; names: string[] }[] = [];
  for (const d of u.disciplines) {
    const place = `${d.project} › ${d.hall}`;
    const last = out[out.length - 1];
    if (last?.place === place) last.names.push(d.name);
    else out.push({ place, names: [d.name] });
  }
  return out;
}
