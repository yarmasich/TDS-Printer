/**
 * Print history → Export CSV. The file leaves the app and is opened in a
 * spreadsheet, so: RFC 4180 quoting, UTC times that mean the same on every
 * machine, and no cell a spreadsheet would run as a formula.
 */
import { RESULTS } from './adminResults';
import { serverTimeIso } from './adminTime';
import { historyRow, type HistoryEntry, type OperatorRow } from './history';
import { shortReason } from './historyReasons';

/** A cell starting with one of these is a formula to Excel, Sheets and Numbers. */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csv(header: readonly string[], rows: readonly (string | number | null | undefined)[][]): string {
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
}

/** The loaded entries, one line per attempt, newest first as on screen. */
export function historyEntriesCsv(entries: readonly HistoryEntry[]): string {
  return csv(
    ['Entry', 'Time (UTC)', 'Result', 'Kind', 'Left label', 'Right label', 'QR contents', 'Operator', 'Identity',
      'Employee ID', 'Project', 'Station', 'Printer', 'Printer address', 'Template', 'Reason', 'Problem',
      'Integration', 'External project', 'Source reference'],
    entries.map(entry => {
      const row = historyRow(entry);
      return [
        entry.id, serverTimeIso(entry.ts) ?? entry.ts, row.status, row.qr ? 'QR' : 'Cable',
        entry.left_text, entry.right_text, entry.qr_scan, row.operator, row.identity.label,
        entry.operator_employee_id, entry.project_name, entry.station_name, entry.printer_name, entry.printer_ip,
        // The short form ("Binding not found"), which a spreadsheet filters on; the page words a refusal as a sentence.
        entry.template_name, entry.reason, row.problem && shortReason(entry.error), entry.integration_id, entry.external_project_id,
        entry.source_reference,
      ];
    }),
  );
}

/** The operator totals, in the order they are shown. */
export function historyOperatorsCsv(rows: readonly OperatorRow[]): string {
  return csv(
    ['Operator', 'Identity', 'Employee ID', RESULTS.sent.word, RESULTS.notSent.word, RESULTS.unconfirmed.word, RESULTS.refused.word,
      'Attempts', 'Last attempt (UTC)'],
    rows.map(row => [
      row.name || 'Not recorded', row.identity.label, row.employeeId, row.sent, row.errors, row.uncertain, row.denied,
      row.attempts, serverTimeIso(row.lastAt) ?? row.lastAt,
    ]),
  );
}

const two = (n: number) => String(n).padStart(2, '0');

export function historyExportName(kind: 'entries' | 'operators', at: Date = new Date()): string {
  return `print-history-${kind}-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}.csv`;
}
