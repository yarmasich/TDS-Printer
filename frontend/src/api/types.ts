/**
 * Hand-written DTOs mirroring the Pydantic models in the backend.
 *
 * These are a stop-gap until ``npm run gen:api`` is run against a live
 * server — at that point `schema.d.ts` will be fully populated and we can
 * switch consumers to `components["schemas"]["X"]`. Keeping these as a
 * thin layer lets every page/store compile from a fresh clone.
 */

/** Wire protocol the printer speaks on port 9100.
 *  - "epl2"    — legacy EZPL framing, retained for existing configurations.
 *  - "ezpl"    — Panduit TDP43ME, model-aware media settings.
 *  - "jscript" — cab JScript (Panduit DP4300H/DP4600H, OEM cab Produkttechnik). */
export type PrinterProtocol = "epl2" | "ezpl" | "jscript" | "brother_ql";

/** Non-blocking conditions a Panduit reports; Brother always reports none. */
export type PrinterWarning = "media_low" | "ribbon_low" | "maintenance_due";

export interface PrinterDeviceStatus {
  state: string;
  media_width_mm: number | null;
  media_type: string | null;
  checked_at: string;
  /** Never block a print. Optional: older servers do not send it. */
  warnings?: PrinterWarning[];
  /** Panduit lifetime marker count (Printer-MIB prtMarkerLifeCount); null when unknown. */
  counter?: number | null;
}
export interface PrinterStatus {
  connection_state?: 'reachable' | 'busy' | 'unreachable';
  printer_id: number;
  online: boolean;
  device_status: PrinterDeviceStatus | null;
  snmp_enabled: boolean;
  snmp_port: number;
  snmp_version: '1' | '2c';
  snmp_source: 'inherited' | 'custom';
  qr_defaults: { media_id: 'DK-2246' | 'DK-2205'; label_length_mm: number };
}

export interface Printer {
  snmp_enabled?: boolean;
  snmp_port?: number;
  snmp_community_configured?: boolean;
  snmp_source?: 'inherited' | 'custom';
  snmp_version?: '1' | '2c';
  qr_media_id?: 'DK-2246' | 'DK-2205';
  qr_label_length_mm?: number;
  material_calibrations?: Record<string, { x_mm: number; y_mm: number }>;
  id: number;
  name: string;
  ip: string;
  port: number;
  notes: string;
  protocol: PrinterProtocol;
  /** Printhead resolution. DP4300H = 300, DP4600H = 600. Scales the raster so
   *  every model prints at the same physical size. */
  dpi: number;
  model: "custom" | "DP4300M" | "DP4300H" | "DP4600H" | "DP4300HD" | "TDP43ME" | "QL-1110NWBc";
}

export interface PingResult {
  printer_id: number;
  ok: boolean;
  ms: number | null;
  error: string;
  /** The printer's own SNMP state; null when it reports none. */
  device_status?: { state: string; checked_at?: string; warnings?: string[]; counter?: number | null } | null;
}

export interface TestPrintResult {
  ok: boolean;
  log_id: number | null;
  template_used: string | null;
  detail: string;
}

export type HAlign = "LEFT" | "CENTER" | "RIGHT";
export type VAlign = "TOP" | "CENTER" | "BOTTOM";

export interface Template {
  id: number;
  name: string;
  printer_id: number;
  printer_ids?: number[];
  bytes_per_row: number;
  height: number;
  left_top: number;
  left_bottom: number;
  left_left: number;
  left_right: number;
  right_top: number;
  right_bottom: number;
  right_left: number;
  right_right: number;
  gap_top: number;
  gap_bottom: number;
  gap_left: number;
  gap_right: number;
  left_text: string;
  right_text: string;
  auto_fit: boolean;
  min_font_pt: number;
  letter_spacing_px: number;
  line_spacing_px: number | null;
  left_pt: number;
  right_pt: number;
  h_align: HAlign;
  v_align: VAlign;
  font_name: string;
  font_style: string;
  left_offset: number;
  right_offset: number;
  /** Horizontal glyph stretch; 1 = none. */
  scale_x: number;
  /** Print each block twice (top rotated 180°) for a two-sided wrap read. */
  mirror_legend: boolean;
  material_sku: string;
  media_height_mm: number;
  media_gap_mm: number;
}

export interface Project {
  id: number;
  name: string;
  require_rfid: boolean;
}

export interface DataHall {
  id: number;
  project_id: number;
  name: string;
}

export interface Discipline {
  id: number;
  data_hall_id: number;
  data_hall_name: string;
  name: string;
  template_id: number | null;
  template_name: string | null;
  printer_id: number | null;
  printer_ids?: number[];
  printer_name: string | null;
  color: string;
  label_count: number;
  /** When on, imports parse "BUNDLE #N" headers and tag labels; Print shows a
   *  bundle picker. */
  bundle_mode: boolean;
  /** The discipline holding this discipline's trunk labels, if linked. */
  trunk_discipline_id?: number | null;
  trunk_discipline_name?: string | null;
  /** Leg labels without a Trunk# (linked legs only): their trunk cannot print. */
  missing_trunk_count?: number;
}

/** One bundle within a discipline (GET /api/labels/bundles). */
export interface Bundle {
  bundle: string;
  count: number;
}

export interface SearchHit {
  label_id: number;
  discipline_id: number;
  discipline_name: string;
  project_name: string;
  data_hall_name: string;
  sheet_name: string;
  row_idx: number;
  left_text: string;
  right_text: string;
  matched_left: boolean;
  matched_right: boolean;
  /** From the workbook's Trunk# / Leg # columns; null for files without them. */
  trunk_no?: string | null;
  leg_no?: string | null;
}

export interface SearchResponse {
  truncated: boolean;
  offset: number;
  query: string;
  expanded: string[];
  hits: SearchHit[];
  total: number;
}

export interface CartItem {
  status: "queued" | "printing" | "uncertain" | "printed";
  error: string;
  id: number;
  label_id: number | null;
  discipline_name: string;
  project_name: string;
  data_hall_name: string;
  left_text: string;
  right_text: string;
  template_name: string | null;
  template_id?: number | null;
  printer_ids?: number[];
  added_at: string;
}

export interface PrintPolicy {
  requires_rfid: boolean;
  configured: boolean;
}

export interface PrintAllResult {
  ok: number;
  errors: { item_id: number; error: string }[];
  log_ids: number[];
  printers?: { printer_name: string; sent: number; failed: number }[];
}

export interface Reason {
  id: number;
  text: string;
  sort_order: number;
}

export interface AuthName {
  id: number;
  name: string;
}

export interface ImportDTO {
  id: number;
  discipline_id: number;
  discipline_name: string;
  data_hall_name: string;
  project_name: string;
  filename: string;
  uploaded_at: string;
  sheets: number;
  rows: number;
  skipped: number;
}

export interface PrintLog {
  label_kind: string;
  qr_scan: string;
  media_code: string;
  printer_model: string;
  source_reference: string;
  station_id: number | null;
  station_name: string;
  printer_name: string;
  id: number;
  ts: string;
  template_name: string;
  printer_ip: string;
  operator: string;
  project_id: number | null;
  project_name: string;
  operator_source: string;
  operator_verified: boolean;
  operator_employee_id: string | null;
  reason: string;
  left_text: string;
  right_text: string;
  status: string;
  error: string;
}

export interface ApiKey {
  id: number;
  name: string;
  prefix: string;
  enabled: boolean;
  created_at: string;
  last_used_at: string | null;
  /** Set for FloorHub integration keys; null for legacy keys. */
  integration_id?: string | null;
}

/** POST /api/api-keys returns the plaintext key exactly once. */
export interface ApiKeyCreated extends ApiKey {
  key: string;
}

/** GET /api/printers/usage — what one printer is tied to, for Admin → Printers. */
export interface PrinterUsage {
  printer_id: number;
  printer_name: string;
  /** `main`: the template's default printer, not only an allowed one. */
  templates: { id: number; name: string; main: boolean }[];
  disciplines: { id: number; name: string; hall: string; project: string; template: string }[];
  stations: { id: number; name: string; default: boolean; enabled: boolean }[];
  integrations: { integration: string; project: string; purpose: "cable_labels" | "qr_labels"; default: boolean }[];
}
