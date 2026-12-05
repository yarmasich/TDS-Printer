/**
 * Rules of the template editor's draft that need no component: when the
 * preview has to be drawn again, whether the name can be saved, which printer
 * a test goes to. The saved payload itself is the editor's reactive form and
 * is not shaped here.
 */

type Draft = Record<string, unknown>;

const same = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((value, i) => value === b[i])
    : a === b;

/**
 * What a change to the draft means for the rendered preview:
 *
 *   none    nothing the renderer reads changed (the name, the allowed
 *           printers, the default printer): keep the picture, send nothing
 *   width   only the character width moved: keep the last frame on screen
 *           while the new one renders (a slider emits continuously)
 *   render  clear the frame and render again
 *
 * The preview printer is not part of the draft; the editor watches it apart.
 * A template without a catalog material is the exception for the name: the
 * renderer then reads the Turn-Tell rotation from the name, so a rename can
 * turn the picture upside down and must redraw.
 */
export function previewImpact(previous: Draft, current: Draft): 'none' | 'width' | 'render' {
  let width = false;
  for (const key of new Set([...Object.keys(previous), ...Object.keys(current)])) {
    if (same(previous[key], current[key])) continue;
    if (key === 'printer_ids' || key === 'printer_id') continue;
    if (key === 'name' && previous.material_sku && current.material_sku) continue;
    if (key !== 'scale_x') return 'render';
    width = true;
  }
  return width ? 'width' : 'none';
}

/**
 * Why this name cannot be saved, or '' when it can. Mirrors the server: the
 * name is trimmed, must not be empty, is at most 200 characters and is unique
 * (compared exactly, as the database does).
 */
export function nameProblem(
  name: string,
  templates: readonly { id: number; name: string }[],
  editId: number | null,
): string {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a template name.';
  if (trimmed.length > 200) return 'Use 200 characters or fewer.';
  if (templates.some(t => t.id !== editId && t.name === trimmed)) return `A template named “${trimmed}” already exists.`;
  return '';
}

/** "<name> copy", then "copy 2", "copy 3"… until the name is free. */
export function duplicateName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let candidate = `${name} copy`;
  let n = 2;
  while (used.has(candidate)) candidate = `${name} copy ${n++}`;
  return candidate;
}

/** The allowed printers after one is ticked or cleared. Order is the order of ticking. */
export function allowedAfterToggle(ids: readonly number[] | undefined, id: number, on: boolean): number[] {
  const current = ids ?? [];
  if (on) return current.includes(id) ? [...current] : [...current, id];
  return current.filter(value => value !== id);
}

/**
 * The printer the preview is drawn for and a test print goes to. It is the
 * template's default printer until the admin picks another allowed one; a
 * pick that is no longer allowed falls back to the default.
 */
export function testPrinterFor(choice: number | null, allowed: readonly number[] | undefined, defaultId: number): number {
  return choice !== null && (allowed ?? []).includes(choice) ? choice : defaultId;
}

/** Said when leaving the editor is refused because a request is in flight. */
export function busyReason(state: { saving: boolean; testing: boolean; calibrating: boolean }): string {
  if (state.saving) return 'The template is still being saved.';
  if (state.testing) return 'The test print is still being sent.';
  if (state.calibrating) return 'The calibration is still being saved.';
  return '';
}
