/**
 * Why an integration's request was refused, in words an admin can act on.
 *
 * A refused request is logged with the machine code the server answered it
 * with (server/app/api/scoped_integrations.py and server/app/trunks.py). The
 * code says what is missing; the sentence says it and where it is set. No
 * imports, so any page that shows print rows can use it (the Overview's
 * `printLine` as well as Print history).
 */

const REFUSALS: ReadonlyMap<string, string> = new Map([
  ['policy_missing', 'The integration has no settings for this project yet. Link it and assign printers on the Integrations page.'],
  ['binding_missing', 'The project is not linked to a TDS project. Link it on the Integrations page.'],
  ['binding_not_found', 'No discipline in the linked TDS project has the hall and discipline names the request gave. Check them in Projects.'],
  ['default_missing', 'The request named no printer, and the project has no default printer for cable labels. Choose one on the Integrations page.'],
  ['printer_not_allowed', 'That printer is not assigned to this project for cable labels. Assign it on the Integrations page.'],
  ['template_not_found', 'The discipline has no template, so its labels cannot print. Assign one in Projects.'],
  ['trunk_not_linked', 'Trunk labels were asked for, but the discipline is not linked to a trunk discipline. Link one in Projects.'],
  ['trunk_template_not_found', 'The trunk discipline has no template, so its trunk labels cannot print. Assign one in Projects.'],
  ['trunk_printer_not_allowed', 'The printer of the trunk labels is not assigned to this project for cable labels. Assign it on the Integrations page.'],
  ['trunk_number_missing', 'A leg has no Trunk#, so its trunk label cannot be found. Upload its workbook again with the Trunk# column.'],
  ['trunk_label_not_found', 'A leg names a trunk that the trunk discipline does not hold. Check the trunk workbook in Import.'],
  ['trunk_label_ambiguous', 'A trunk number appears more than once in the trunk discipline, so which label to print is not clear. Correct the trunk workbook and upload it again.'],
  ['printer_fault', 'The printer reported a fault (out of labels, head open or similar), so nothing was sent. Check the printer.'],
]);

/** The sentence for a refusal code; `null` for anything else (a sentence already, or a code not worded here). */
export function refusalReason(code: string): string | null {
  return REFUSALS.get(code.trim()) ?? null;
}

/** A reason code such as `binding_not_found`, as opposed to a sentence. */
const REASON_CODE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;

/**
 * The short form of a stored reason, as the Overview has always shown it: a
 * code tidied ("Binding not found"), anything else as it was, capitalised.
 * Print history's export keeps this form; the page uses `refusalReason`.
 */
export function shortReason(text: string): string {
  const reason = text.trim();
  const tidy = REASON_CODE.test(reason) ? reason.replace(/_/g, ' ') : reason;
  return tidy.charAt(0).toUpperCase() + tidy.slice(1);
}
