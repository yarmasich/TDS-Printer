/**
 * The admin's words for how a print went, and the tone each is drawn in. Every
 * admin page that shows a print's result reads them here (Overview, Print
 * history and its export, QR labels, Legacy API keys, Import), so the same
 * history row has the same word and colour wherever it appears:
 *
 *   Sent         status `ok`: handed to the printer. The printer does not
 *                confirm that the label came out, so never "Printed".
 *   Not sent     status `error`: the server sent nothing that could print,
 *                so it is safe to print again. Not "Failed", which could
 *                also be read as "printed badly" or "may have printed".
 *   Unconfirmed  status `uncertain`, or a `sending` that was interrupted: it
 *                may have printed; check the printer before printing again.
 *   Refused      status `denied`: an API request turned away before anything
 *                reached a printer.
 *
 * The operator pages use the same three words for their own results
 * (docs/superpowers/specs/2026-12-05-operator-redesign-design.md).
 * No imports, so any data module can use it without a cycle.
 */

export type ResultTone = 'ok' | 'warn' | 'danger' | 'muted';
export type ResultKind = 'sent' | 'notSent' | 'unconfirmed' | 'refused';

export const RESULTS: Readonly<Record<ResultKind, { word: string; tone: ResultTone }>> = {
  sent: { word: 'Sent', tone: 'ok' },
  notSent: { word: 'Not sent', tone: 'danger' },
  unconfirmed: { word: 'Unconfirmed', tone: 'warn' },
  refused: { word: 'Refused', tone: 'muted' },
};

const KIND_OF_STATUS: Readonly<Record<string, ResultKind>> = {
  ok: 'sent',
  error: 'notSent',
  uncertain: 'unconfirmed',
  // A job interrupted before the printer answered: nobody knows either.
  sending: 'unconfirmed',
  denied: 'refused',
};

/** The word and tone of a stored print status; `null` for a status this build does not know. */
export function resultOf(status: string): { word: string; tone: ResultTone } | null {
  const kind = Object.prototype.hasOwnProperty.call(KIND_OF_STATUS, status) ? KIND_OF_STATUS[status] : undefined;
  return kind ? { ...RESULTS[kind] } : null;
}

/** A count in running text: "1,200 sent", "3 not sent", "1 unconfirmed", "2 refused". */
export function resultCount(count: number, kind: ResultKind): string {
  return `${count.toLocaleString('en-US')} ${RESULTS[kind].word.toLowerCase()}`;
}
