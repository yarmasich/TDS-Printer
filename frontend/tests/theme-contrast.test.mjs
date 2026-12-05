/**
 * Reads the real token values out of src/style.css and computes WCAG 2.1
 * contrast for every foreground/background pair the dark theme produces.
 * Parsing the stylesheet rather than restating the palette is the point: a
 * table that can drift from the CSS proves nothing.
 *
 * Scope is the DARK palette and the theme-invariant surfaces — the values this
 * theme introduced. Light mode is the untouched baseline and carries
 * pre-existing shortfalls (listed in the change's report), so asserting it
 * here would only need an allowlist.
 *
 * The admin's glass surfaces are the exception to both halves of that: they
 * are translucent, so their worst case is computed here from the tokens, and
 * they are new in both themes, so the light theme is asserted for them too.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
/** The admin skin, imported by pages/Admin.vue; its tokens stay in style.css above. */
const adminCss = readFileSync(new URL('../src/admin.css', import.meta.url), 'utf8');

/** Tokens declared in one top-level rule, e.g. `:root` or `.tds-dark`. */
function tokens(selector) {
  const start = css.indexOf(selector + ' {');
  assert.notEqual(start, -1, `${selector} block missing from style.css`);
  const body = css.slice(start, css.indexOf('\n}', start));
  const found = {};
  for (const [, name, value] of body.matchAll(/--tds-([\w-]+):\s*(#[0-9a-fA-F]{3,8});/g)) {
    found[name] = value;
  }
  return found;
}

const LIGHT = tokens(':root');
const DARK = {...LIGHT, ...tokens('.tds-dark')};   // dark overrides a light base

const luminance = (hex) => {
  let h = hex.slice(1);
  if (h.length === 3) h = [...h].map(c => c + c).join('');
  const [r, g, b] = [0, 2, 4]
    .map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const BODY = 4.5;   // SC 1.4.3 body text
const UI = 3;       // SC 1.4.11 informational boundary / state indicator

/** [foreground token, background token, threshold, what it paints] */
const DARK_PAIRS = [
  ['ink', 'surface', BODY, 'primary text on a card'],
  ['ink', 'sunken', BODY, 'primary text on the page'],
  ['ink', 'muted', BODY, 'primary text on a chip'],
  ['ink', 'surface-hover', BODY, 'primary text on a hovered row'],
  ['ink-2', 'surface', BODY, 'body text on a card'],
  ['ink-2', 'sunken', BODY, 'body text on the page'],
  ['ink-2', 'muted', BODY, 'body text on a chip'],
  ['ink-2', 'surface-hover', BODY, 'body text on a hovered row'],
  ['ink-3', 'surface', BODY, 'muted caption on a card'],
  ['ink-3', 'sunken', BODY, 'muted caption on the page'],
  ['ink-3', 'muted', BODY, 'muted caption on a chip'],
  ['ink-4', 'surface', BODY, 'faint metadata on a card'],
  ['ink-4', 'sunken', BODY, 'faint metadata on the page'],
  ['ink-4', 'muted', UI, 'hovered control border'],
  ['edge-strong', 'surface', UI, 'native control border on a card'],
  ['edge-strong', 'sunken', UI, 'native control border on the page'],
  ['edge-strong', 'muted', UI, 'off-state indicator dot'],
  ['accent', 'surface', BODY, 'link or icon on a card'],
  ['accent', 'sunken', BODY, 'link or icon on the page'],
  ['accent-ink', 'surface', BODY, 'disclosure link on a card'],
  ['accent-ink', 'sunken', BODY, 'in-progress status on a cart row'],
  ['accent-ink', 'accent-soft', BODY, 'text on an accent tint'],
  ['accent-ink', 'accent-soft-hover', BODY, 'text on a hovered accent tint'],
  ['accent-solid-ink', 'accent-solid', BODY, 'cart count pill'],
  ['accent-edge', 'surface', UI, 'accent control border on a card'],
  ['danger', 'surface', BODY, 'error text on a card'],
  ['danger', 'sunken', BODY, 'error text on the page'],
  ['danger', 'danger-soft', BODY, 'error text on an error tint'],
  ['danger-edge', 'surface', UI, 'error control border on a card'],
  ['warn', 'surface', BODY, 'warning text on a card'],
  ['warn', 'sunken', BODY, 'warning text on the page'],
  ['warn', 'warn-soft', BODY, 'warning text on a warning tint'],
  ['warn-edge', 'surface', UI, 'warning control border on a card'],
  ['ok', 'surface', BODY, 'success text on a card'],
  ['ok', 'ok-soft', BODY, 'success text on a success tint'],
  ['ok-solid', 'surface', UI, 'on-state indicator dot'],
  ['badge', 'badge-soft', BODY, 'protocol badge text on its tint'],
  ...glassPairs('ink-3'),
  ['glass-ink-3', 'glass-solid', BODY, 'muted caption on admin glass (the admin points --tds-ink-3 here)'],
];

/** Light theme, admin glass only: the one place light values are new. */
const LIGHT_GLASS_PAIRS = glassPairs('glass-ink-3');

/**
 * Text on a glass panel. `--tds-glass-solid` is the opaque stand-in for the
 * translucent `--tds-glass` at its worst; a test below recomputes it. In the
 * light theme the admin re-points `--tds-ink-3` to `--tds-glass-ink-3`
 * (asserted below), so that is the muted ink this list names there.
 */
function glassPairs(muted) {
  return [
    ['ink', 'glass-solid', BODY, 'primary text on admin glass'],
    ['ink-2', 'glass-solid', BODY, 'body text on admin glass'],
    [muted, 'glass-solid', BODY, 'muted caption on admin glass'],
    ['accent-ink', 'glass-solid', BODY, 'link on admin glass'],
    ['danger', 'glass-solid', BODY, 'error text on admin glass'],
    ['warn', 'glass-solid', BODY, 'warning text on admin glass'],
    ['ok', 'glass-solid', BODY, 'success text on admin glass'],
  ];
}

/** Same hex in both themes, so one check covers them. */
const INVARIANT_PAIRS = [
  ['stage-ink', 'stage', BODY, 'inherited text on the workspace light table'],
  ['stage-ink', 'stage-sheet', BODY, 'annotation on white label stock'],
  ['stage-ink', 'stage-sunken', BODY, 'label text fallback on the sticker stage'],
  ['stage-ink', 'stage-muted', BODY, 'inherited text on the QR preview'],
  ['stage-ink-2', 'stage', BODY, 'SVG area labels on the light table'],
  ['stage-ink-2', 'stage-muted', BODY, 'QR preview caption'],
  ['stage-accent-ink', 'stage-sunken', BODY, 'matched-side caption on the sticker stage'],
  ['stage-accent', 'stage', UI, 'dashed print-area guide on the light table'],
  ['stage-accent', 'stage-sheet', UI, 'dashed print-area guide on label stock'],
];

function check(palette, pairs, label) {
  const failures = [];
  for (const [fg, bg, need, what] of pairs) {
    assert.ok(palette[fg], `--tds-${fg} is not declared`);
    assert.ok(palette[bg], `--tds-${bg} is not declared`);
    const ratio = contrast(palette[fg], palette[bg]);
    if (ratio < need) {
      failures.push(
        `${what}: --tds-${fg} (${palette[fg]}) on --tds-${bg} (${palette[bg]}) ` +
        `= ${ratio.toFixed(2)}:1, needs ${need}:1`,
      );
    }
  }
  assert.deepEqual(failures, [], `${label}\n  ` + failures.join('\n  '));
}

test('the dark palette clears WCAG AA for every pair it paints', () => {
  check(DARK, DARK_PAIRS, 'dark theme contrast failures');
});

test('the label light table clears AA in both themes', () => {
  check(LIGHT, INVARIANT_PAIRS, 'invariant surfaces, light theme');
  check(DARK, INVARIANT_PAIRS, 'invariant surfaces, dark theme');
  for (const [fg, bg] of INVARIANT_PAIRS) {
    assert.equal(LIGHT[fg], DARK[fg], `--tds-${fg} must not flip with the theme`);
    assert.equal(LIGHT[bg], DARK[bg], `--tds-${bg} must not flip with the theme`);
  }
});

test('a label light table always stands clear of the card it sits on', () => {
  // The white stock must read as an object on the page, not as the page.
  assert.ok(contrast(DARK['stage'], DARK['surface']) >= UI);
});

// ── Admin glass ─────────────────────────────────────────────────────────────

/** `--tds-name: rgb(r g b / a);` declarations in one token block. */
function translucent(selector) {
  const start = css.indexOf(selector + ' {');
  const body = css.slice(start, css.indexOf('\n}', start));
  const found = {};
  for (const [, name, r, g, b, a] of body.matchAll(/--tds-([\w-]+):\s*rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)\s*\);/g)) {
    found[name] = {rgb: [Number(r), Number(g), Number(b)], alpha: Number(a)};
  }
  return found;
}

const LIGHT_ALPHA = translucent(':root');
const DARK_ALPHA = {...LIGHT_ALPHA, ...translucent('.tds-dark')};

const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const over = (top, under) => under.map((u, i) => top.rgb[i] * top.alpha + u * (1 - top.alpha));
const toHex = (rgb, round) => '#' + rgb.map(c => round(c).toString(16).padStart(2, '0')).join('');

/** Paint order of the backdrop in admin.css: glow-a over glow-b over glow-c over the page. */
const GLOWS = ['admin-glow-c', 'admin-glow-b', 'admin-glow-a'];

/**
 * The backdrop colour that leaves the least contrast under a glass surface:
 * every glow at its peak alpha at the same point. No viewport reaches it (the
 * peaks sit in three different corners), so nothing on screen can be worse.
 */
function worstBackdrop(palette, alpha) {
  for (const name of ['admin-bg', ...GLOWS]) assert.ok(palette[name] || alpha[name], `--tds-${name} is not declared`);
  return GLOWS.reduce((under, name) => over(alpha[name], under), channels(palette['admin-bg']));
}

/** A translucent surface over that backdrop, rounded toward less contrast. */
function worstCase(surface, palette, alpha, round) {
  assert.ok(alpha[surface], `--tds-${surface} is not declared as rgb(r g b / a)`);
  return toHex(over(alpha[surface], worstBackdrop(palette, alpha)), round);
}

// Light text loses contrast as its background gets lighter, dark text as it
// gets darker, so each theme rounds the composite the unhelpful way.
const THEMES = [
  {name: 'light', palette: LIGHT, alpha: LIGHT_ALPHA, round: Math.floor},
  {name: 'dark', palette: DARK, alpha: DARK_ALPHA, round: Math.ceil},
];

test('--tds-glass-solid is the worst case of --tds-glass over the admin backdrop', () => {
  for (const {name, palette, alpha, round} of THEMES) {
    assert.equal(
      palette['glass-solid'], worstCase('glass', palette, alpha, round),
      `${name}: recompute --tds-glass-solid after changing --tds-glass, --tds-admin-bg or a glow`,
    );
    // "All glows at once" is only the worst case while every glow moves the
    // page toward the text colour. One that moves it away would make some
    // partial mix worse, and this arithmetic would no longer be a bound.
    const page = channels(palette['admin-bg']);
    const towardText = name === 'light' ? (a, b) => a < b : (a, b) => a > b;
    for (const glow of GLOWS) {
      assert.ok(
        towardText(luminance(toHex(over(alpha[glow], page), Math.round)), luminance(palette['admin-bg'])),
        `${name}: --tds-${glow} must ${name === 'light' ? 'darken' : 'lighten'} --tds-admin-bg`,
      );
    }
  }
});

test('text on admin glass clears AA in the light theme too', () => {
  check(LIGHT, LIGHT_GLASS_PAIRS, 'admin glass, light theme');
});

test('the admin reads its muted ink from --tds-glass-ink-3 in both themes', () => {
  // Without this re-point the light theme paints --tds-ink-3 (#64748b) on
  // glass, which is 4.2:1 at the worst case; the pairs above would be
  // asserting a colour the admin does not use.
  assert.ok(
    /html\.tds-admin \{[^}]*--tds-ink-3:\s*var\(--tds-glass-ink-3\);/.test(adminCss),
    'admin.css must declare `--tds-ink-3: var(--tds-glass-ink-3);` in its `html.tds-admin {` block',
  );
  assert.equal(DARK['glass-ink-3'], DARK['ink-3'], 'dark needs no correction, so the two must not drift apart');
});

test('placeholder and caption text holds on a sunken glass well', () => {
  // Search fields, segmented controls and form fields sit on --tds-glass-sunken,
  // some of them straight on the backdrop. There is no solid token for it, so
  // the composite is computed here.
  for (const {name, palette, alpha, round} of THEMES) {
    const well = worstCase('glass-sunken', palette, alpha, round);
    for (const ink of ['ink', 'ink-2', 'glass-ink-3']) {
      const ratio = contrast(palette[ink], well);
      assert.ok(ratio >= BODY, `${name}: --tds-${ink} on a sunken well (${well}) = ${ratio.toFixed(2)}:1, needs ${BODY}:1`);
    }
  }
});

test('text set straight on the admin backdrop holds at its worst point', () => {
  // A page title, its one-line description, a toolbar note and an "Updated"
  // stamp are on no panel: the backdrop itself is their background, and on a
  // phone both blue glows sit right behind the page header. The muted ink
  // that panels use drops to about 3.5:1 on the worst backdrop (and measures
  // 4.1:1 on a real 390px screen), so text outside a panel takes its muted
  // colour from --admin-page-muted instead.
  const [, token] = /html\.tds-admin \{[^}]*--admin-page-muted:\s*var\(--tds-([\w-]+)\);/.exec(adminCss) ?? [];
  assert.ok(token, 'admin.css must declare `--admin-page-muted: var(--tds-<ink>);` in its `html.tds-admin {` block');
  for (const {name, palette, alpha, round} of THEMES) {
    const page = toHex(worstBackdrop(palette, alpha), round);
    for (const ink of ['ink', token]) {
      const ratio = contrast(palette[ink], page);
      assert.ok(ratio >= BODY, `${name}: --tds-${ink} on the bare backdrop (${page}) = ${ratio.toFixed(2)}:1, needs ${BODY}:1`);
    }
  }
});

// ── Operator pages ──────────────────────────────────────────────────────────

/**
 * Light pairs the operator pages paint and the admin did not assert in the
 * light theme: state words on their opaque soft tints (chips, the notice
 * row, the attention blocks), the matched cable number on its accent tint,
 * and the label of the filled sky button (Find, Print). The light primary is
 * sky-700, the same hex as --tds-accent-ink (src/admin.css re-points
 * --p-primary-color there).
 */
const OPERATOR_LIGHT_PAIRS = [
  ['ok', 'ok-soft', BODY, '"Sent" chip and the all-sent block'],
  ['warn', 'warn-soft', BODY, 'an unconfirmed chip, a supply notice, a wider-scope site chip'],
  ['danger', 'danger-soft', BODY, 'a not-sent block, a fault notice, "Site unavailable"'],
  ['accent-ink', 'accent-soft-hover', BODY, 'the matched cable number in a label line, the "3 in batch" chip'],
  ['accent-solid-ink', 'accent-ink', BODY, 'white label of the filled sky button (light primary #0369a1)'],
];

test('the light pairs the operator pages paint clear AA', () => {
  check(LIGHT, OPERATOR_LIGHT_PAIRS, 'operator pages, light theme');
  assert.equal(LIGHT['accent-ink'], '#0369a1', 'the light primary the Print button is filled with');
  assert.match(adminCss, /--p-primary-color:\s*var\(--tds-accent-ink\);/, 'admin.css fills the light primary with accent-ink');
});
