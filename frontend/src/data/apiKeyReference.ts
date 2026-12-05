/**
 * What a developer needs to call the API with a legacy key: the routes such
 * a key is accepted on and a request that can be pasted into a terminal.
 * No Vue and no DOM (tests/api-keys-reference.test.mjs).
 */
import type { PrinterUsage } from '@/api/types';

export interface ApiEndpoint {
  method: 'GET' | 'POST';
  path: string;
  /** What the route does, as a sentence without the full stop. */
  does: string;
}

/**
 * Every route guarded by `require_legacy_print` or `require_legacy_catalog`
 * (server/app/api/integrations.py, qr_labels.py), printing first.
 */
export const LEGACY_ENDPOINTS: readonly ApiEndpoint[] = [
  { method: 'POST', path: '/api/v1/print', does: 'Print one cable label, with its trunk label when asked' },
  { method: 'POST', path: '/api/v1/print-batch', does: 'Print up to 500 labels of one discipline in a single request' },
  { method: 'POST', path: '/api/v1/qr-labels', does: 'Print a QR label on a Brother printer; /preview returns the image without printing' },
  { method: 'GET', path: '/api/v1/printers', does: 'List the printers with address and port, and whether each one answers' },
  { method: 'GET', path: '/api/v1/printer-catalog', does: 'List the printers with model, resolution and QR roll defaults' },
];

/** `apiUrl()` gives a path when the API is on this origin; an example needs the host. */
export function absoluteUrl(url: string, origin: string): string {
  return /^https?:\/\//i.test(url) ? url : origin + url;
}

export interface ExampleDiscipline {
  id: number;
  name: string;
  hall: string;
  project: string;
  /** Where the example prints when the request names no printer. */
  printer: string;
  printerId: number;
}

/**
 * A real discipline for the request example: the first one (in the server's
 * project, hall, discipline order per printer) whose template has that
 * printer as its default, so the request works as written. `null` when
 * nothing can print yet.
 */
export function exampleDiscipline(usage: readonly PrinterUsage[] | null | undefined): ExampleDiscipline | null {
  for (const entry of usage ?? []) {
    const defaults = new Set(entry.templates.filter(template => template.main).map(template => template.name));
    const discipline = entry.disciplines.find(candidate => defaults.has(candidate.template));
    if (discipline) {
      return {
        id: discipline.id,
        name: discipline.name,
        hall: discipline.hall,
        project: discipline.project,
        printer: entry.printer_name,
        printerId: entry.printer_id,
      };
    }
  }
  return null;
}

/** The environment variable the example reads the key from, so no key is ever on screen. */
export const KEY_VARIABLE = '$TDS_API_KEY';

/** Inside single quotes a POSIX shell takes everything literally except the quote itself. */
const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * A curl call that prints one cable label. With a discipline it is named in
 * full (project, data hall, discipline), which the API needs when the same
 * discipline name exists in two halls; without one the body says what to
 * fill in. The body is one field per line: it reads better than a single
 * long line, and a quoted string may span lines in a shell.
 */
export function curlExample(printUrl: string, discipline: ExampleDiscipline | null): string {
  const scope: [string, string][] = discipline
    ? [['project', discipline.project], ['data_hall', discipline.hall], ['discipline', discipline.name]]
    : [['project', 'PROJECT'], ['discipline', 'DISCIPLINE']];
  const fields: [string, string][] = [['cable', '1.1'], ...scope];
  const body = [
    '{',
    fields.map(([name, value]) => `    ${JSON.stringify(name)}: ${JSON.stringify(value)}`).join(',\n'),
    '  }',
  ].join('\n');
  return [
    `curl -X POST ${printUrl} \\`,
    `  -H "X-API-Key: ${KEY_VARIABLE}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d ${shellQuoted(body)}`,
  ].join('\n');
}
