/**
 * The cable keypad of a touch screen (components/print/CableKeypad.vue): the
 * whole search grammar (7.12, 7.1-12, 7.1,3,5, 7.*) on sixteen keys, so a
 * gloved hand never needs the system keyboard. Keys write into the search
 * field at its caret; they never search. "abc" hands over to the system
 * keyboard for a text search.
 */

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | '-' | ',' | '*' | 'back' | 'abc';

export const KEYPAD_ROWS: KeypadKey[][] = [
  ['7', '8', '9', 'back'],
  ['4', '5', '6', '-'],
  ['1', '2', '3', ','],
  ['.', '0', '*', 'abc'],
];

const NAMES: Partial<Record<KeypadKey, string>> = {
  back: 'Delete the last character',
  abc: 'Type letters',
  '.': 'Dot',
  '-': 'Dash, for a range',
  ',': 'Comma, for a list',
  '*': 'Star, for a whole trunk',
};

/** The accessible name of a key. */
export function keyLabel(key: KeypadKey): string {
  return NAMES[key] ?? key;
}

/** The field after a key: written at the caret (replacing a selection), or the character before it deleted. */
export function applyKey(value: string, start: number, end: number, key: KeypadKey): { value: string; caret: number } {
  const clamp = (n: number) => Math.max(0, Math.min(value.length, Number.isFinite(n) ? n : value.length));
  let from = clamp(Math.min(start, end));
  const to = clamp(Math.max(start, end));
  if (key === 'abc') return { value, caret: from };
  if (key === 'back') {
    if (from === to) {
      if (from === 0) return { value, caret: 0 };
      from -= 1;
    }
    return { value: value.slice(0, from) + value.slice(to), caret: from };
  }
  return { value: value.slice(0, from) + key + value.slice(to), caret: from + key.length };
}
