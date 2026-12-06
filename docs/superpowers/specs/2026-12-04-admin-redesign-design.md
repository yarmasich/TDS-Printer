# Admin redesign

> Mockups, drafts and screenshots used while building this were working files and are not kept in the
> repository (owner, 2026-12-05). Where this text names a mock-*.png, admin.html or operator.html, read it as
> the description around it; the built pages are the reference now.

Reference mockup (authoritative for look and proportions): `docs/superpowers/specs/admin-redesign/admin.html`
and the four PNGs next to it (`mock-overview-dark.png`, `mock-overview-light.png`, `mock-printers-dark.png`,
`mock-printers-light.png`). Its CSS is the source of the token values below.

Per-area maps of today's code (purpose, contracts, UX problems with file:line, ideas), one JSON per area:
`/private/tmp/claude-501/-Users-yaroslavmasich-Project-Cursor-TDS-Printer/98b51874-1187-480a-8055-5f09f72a7b4e/scratchpad/map/`
(`printers.json`, `templates.json`, `projects.json`, `stations.json`, `lists.json`, `import.json`, `qr-labels.json`,
`history.json`, `integrations.json`, `api-keys.json`, `shell.json`, `backend.json`, `tests.json`).

## Intent

The admin is one page with a flat menu of ten sections in no meaningful order, each section styled and behaving
its own way, no landing page and no links between related things. The owner asked for it to be rebuilt: more
logical, more capable, modern, in the glass style of a reference dashboard (dark translucent panels, a navigation
rail, stat tiles). Print and Kiosk (operator pages on tablets) are out of scope and must not change.

## Goals

1. One admin shell: grouped navigation in setup order, a top bar with search, a new Overview landing page.
2. One page pattern and one small UI kit used by every section.
3. Sections are connected: related entities are links that open the right section on the right item.
4. Glass look in both light and dark themes, admin only.
5. Fix the real usability defects found in the maps (stale data, missing states, unsafe defaults, lost errors).

## Non-goals

- No change to Print, Kiosk, station login, admin login, or any printing/rendering/import logic.
- No rewrite of the template geometry/preview code, no new data model, no migration.
- No new runtime dependency and no network dependency (CSP is `font-src 'self'`, `script-src 'self'`).

## Hard constraints (from `map/tests.json` and `map/shell.json` — read both)

- CSS layers stay `theme, base, primevue, utilities`; app rules are unlayered and beat utilities.
- In `frontend/src/style.css` the first `:root {` and first `.tds-dark {` remain the token blocks; every existing
  `--tds-*` value stays opaque hex and unchanged. New tokens are new names.
- The admin skin is scoped by the class `tds-admin` on `<html>` (the only scope that reaches teleported
  PrimeVue overlays and lets `--p-*` overrides work). No bare `.p-*` rule in admin files.
- Never put `backdrop-filter`, `filter`, `transform` on `html`/`body`. No z-index on `.p-*` overlays; shell
  chrome z-index stays below 100.
- Text-coupled files: `HistorySection.vue` (`<script setup lang="ts">`, single-line imports, top-level `load`,
  `since`, `until`, `logs`, `error`, `loading`; injected identifier list at
  `tests/history-date-range.test.mjs:36` must be updated in the same change if new top-level identifiers are
  used), `PrintersSection.vue` (exact `panduitSnmp` line; the two `v-if` + `<h3>` adjacencies for
  `Device status` and `QR label defaults`), `ProjectsTree.vue` (plain `<script lang="ts">` exports
  `blockerSummary`, `forceDeleteMessage`, `deleteWithForce`), `AdminLogin.vue` (untouched).
- Tested pure modules keep their exports and output strings (`src/data/*`, `src/composables/adminRequests.ts`,
  `src/api/client.ts` token routing). New logic that needs tests lives in component-free modules under
  `src/data` with flat `tests/<name>.test.mjs` files. Do not run a formatter over SFCs.
- Sections stay inside `<KeepAlive>`; the shell keeps awaiting the active section's `canLeave()`.
- Existing URLs keep working: `/admin`, `/admin#<key>` for the ten current keys.
- Touch targets ≥ 44px on coarse pointers. Label previews stay on the `--tds-stage-*` light plate.

## Information architecture

Keys are stable; only grouping, order and labels change. `overview` is new and is the default for a bare `/admin`.

| Group | Key | Label | Icon |
|---|---|---|---|
| — | `overview` | Overview | `pi pi-th-large` |
| Setup | `printers` | Printers | `pi pi-print` |
| Setup | `templates` | Templates | `pi pi-tags` |
| Setup | `projects` | Projects | `pi pi-sitemap` |
| Setup | `stations` | Stations | `pi pi-desktop` |
| Setup | `lists` | Operators & reasons | `pi pi-users` |
| Labels | `import` | Import | `pi pi-upload` |
| Labels | `qr-labels` | QR labels | `pi pi-qrcode` |
| Activity | `history` | Print history | `pi pi-history` |
| System | `integrations` | Integrations | `pi pi-share-alt` |
| System | `api-keys` | Legacy API keys | `pi pi-key` |

Setup follows the dependency order of the system: printer → template → project/hall/discipline → station.

### Hash grammar

`#<key>` · `#<key>/<id>` (open/focus one entity) · `#<key>/new` (open the create form) · optional
`?name=value&…` after either (section parameters, e.g. `#history?status=error`, `#qr-labels?printer=7`,
`#import?project=3&discipline=41`). Unknown key → `overview`.

A create link is a command, not a place: once its section has taken it, the address is rewritten in place to
`#<key>`, so a reload or Back does not open the form again. A link to one entity stays as it is.

Parameters the sections accept: `printers?filter=all|cable|qr|other|attention`, `printers?group=none|project` · `templates?filter=all|used|unused|attention`,
`templates/new?printer=<id>` · `projects?project=<id>`, `projects?filter=attention` ·
`stations?status=disabled|attention|limited`, `?printer=<id>`, `?project=<id>`, `?q=<text>` ·
`lists/operators`, `lists/reasons`, `lists?operator=<name>`, `lists?reason=<text>` ·
`import?project=<id>&discipline=<id>` (also with `/new`), `import/<fileId>` · `qr-labels?printer=<id>` ·
`history?status=error|uncertain|sent|denied&project=<id>&station=<id>&operator=<name>&period=today|7d|30d|all`,
`history/<logId>` · `integrations/<uuid>` · `api-keys/<id or name>`.

## Shell

```
┌──────────┬───────────────────────────────────────────────────────────────┐
│ ▮ TDS    │ [ Find a printer, template, discipline or station   ⌘K ]      │
│  Printer │                                  Print  Kiosk  ◐  Sign out    │
│ Overview │───────────────────────────────────────────────────────────────│
│ Setup    │  Page title                               [secondary][primary]│
│  Printers│  one-line purpose                                             │
│  …       │  [search] [ All | … ]                                         │
│ Labels   │  ┌ panel ───────────────────────────────────────────────────┐ │
│ Activity │  │                                                          │ │
│ System   │  └──────────────────────────────────────────────────────────┘ │
└──────────┴───────────────────────────────────────────────────────────────┘
```

- The global header in `App.vue` is hidden on the `admin` route only; the admin shell is full height with its own
  top bar (Print, Kiosk, theme toggle, Sign out).
- Rail: expanded (248px, icon + label + count) or collapsed (72px, icons with tooltips); the choice is remembered
  in `localStorage['tds-admin-rail']`. Below 1280px it starts collapsed; below 900px it is replaced by a menu
  button that opens the same navigation in a PrimeVue `Drawer`.
- The current item carries the orange label-tape marker (`--tds-selected`) and `aria-current="page"`.
- Counts in the rail (printers, templates, projects, stations) and the attention badge on Overview come from the
  overview store.
- Command palette (PrimeVue `Dialog`, opened by the search button, `⌘K` / `Ctrl+K`): sections, actions
  (Add printer, New template, Add station, Import labels) and entities (printers, templates, stations,
  disciplines). Enter navigates through the same `navigate()` as the rail.
- One `navigate(target)` for everything (rail, palette, links, tiles): validate, single-flight lock, await the
  active section's `canLeave()`, restore the URL on refusal, set `document.title`, move focus to the content
  region.
- Sections are loaded with `defineAsyncComponent` (a broken section must not take the shell down) and rendered
  inside `<KeepAlive>`.

## Visual system

Glass is chrome, not content: rail, top bar, panels and tiles are translucent over a fixed backdrop of soft glows;
tables, forms and label previews stay legible on them. Only surfaces that content scrolls under (top bar, dialogs,
drawers, select overlays) use `backdrop-filter`; panels do not need it over a smooth backdrop. Every glass surface
has an opaque fallback under `@supports not (backdrop-filter: blur(1px))` and
`@media (prefers-reduced-transparency: reduce)`.

### Tokens (add inside the existing `:root {` / `.tds-dark {` blocks)

| Token | Light | Dark |
|---|---|---|
| `--tds-admin-bg` | `#eef2f8` | `#060b1a` |
| `--tds-admin-glow-a` | `rgb(125 211 252 / .55)` | `rgb(14 165 233 / .30)` |
| `--tds-admin-glow-b` | `rgb(165 180 252 / .50)` | `rgb(99 102 241 / .36)` |
| `--tds-admin-glow-c` | `rgb(253 186 116 / .16)` | `rgb(234 88 12 / .10)` |
| `--tds-glass` | `rgb(255 255 255 / .74)` | `rgb(15 23 42 / .50)` |
| `--tds-glass-strong` | `rgb(255 255 255 / .86)` | `rgb(15 23 42 / .70)` |
| `--tds-glass-sunken` | `rgb(241 245 249 / .70)` | `rgb(2 6 23 / .42)` |
| `--tds-glass-edge` | `rgb(15 23 42 / .09)` | `rgb(148 163 184 / .20)` |
| `--tds-glass-shine` | `rgb(255 255 255 / .95)` | `rgb(255 255 255 / .09)` |
| `--tds-glass-shadow` | `0 1px 2px rgb(15 23 42 / .04), 0 12px 32px -12px rgb(30 41 59 / .18)` | `0 1px 2px rgb(0 0 0 / .3), 0 18px 40px -16px rgb(0 0 0 / .65)` |
| `--tds-glass-solid` (hex, worst-case composite of `--tds-glass` over the backdrop, for the contrast test) | computed | computed |
| `--tds-led-ok` / `-warn` / `-bad` / `-idle` | `#10b981` / `#f59e0b` / `#ef4444` / `#94a3b8` | `#34d399` / `#fbbf24` / `#f87171` / `#64748b` |

Expose `glass`, `glass-strong`, `glass-sunken`, `glass-edge` as Tailwind colours in `@theme inline`.
Extend `tests/theme-contrast.test.mjs`: ink, ink-2, ink-3, accent-ink, danger, warn, ok on `--tds-glass-solid`
at 4.5:1 in dark and (new list, glass only) in light.

Backdrop (on the shell root, `background-attachment: fixed`): three radial gradients (glow-a top-left, glow-b
top-right, glow-c bottom) over `--tds-admin-bg`, as in the mockup.

### Type

Self-hosted (files in `frontend/src/assets/fonts/`, OFL licence file beside them, `font-display: swap`, applied
only under `html.tds-admin`): **Barlow** 400/500/600 for text, **Barlow Semi Condensed** 500/600 for page titles,
tile numerals and the brand. Source files:
`/private/tmp/claude-501/-Users-yaroslavmasich-Project-Cursor-TDS-Printer/98b51874-1187-480a-8055-5f09f72a7b4e/scratchpad/mock/fonts/`
(licence: `…/scratchpad/fonts/x-fontsource-barlow-5.3.0/package/LICENSE`).
Scale: 12.5 caption · 13.5 secondary · 15 body · 17 panel title (600) · 30 page title (Semi Condensed 600) ·
40 tile numeral (Semi Condensed 600, `tabular-nums`). Sentence case everywhere; no all-caps labels; numbers and
addresses use `tabular-nums`, not a monospace face (monospace only for literal keys/tokens).

### Shape, colour roles, motion

- Radius by rank: rail 22 · top bar 16 · panels and tiles 18 · controls 11 · chips 999.
- Sky accent = interactive (primary button, links, focus). Under `html.tds-admin` PrimeVue's primary maps to the
  sky accent. Orange `--tds-selected` = "you are here" and attention only. Green/amber/red = state only.
- Status LED (`ok` / `warn` / `bad` / `idle`) is the one signature device: a glowing dot used for printers
  wherever they appear. Status chips stay on opaque soft tints.
- Motion only answers an action (rail collapse, palette, dialog, row expansion); `prefers-reduced-motion` respected.

## UI kit (`frontend/src/components/admin/ui/`)

| Component | Contract |
|---|---|
| `AdminPage.vue` | props `title`, `description?`, `count?`; slots `actions`, `toolbar`, default. Renders the page `<h1>`. Root carries `admin-touch`. |
| `AdminPanel.vue` | props `title?`, `description?`, `flush?` (no body padding, for tables/lists), `tone?: 'default' \| 'warn' \| 'danger'`; slots `actions`, default, `footer`. Panel title is `<h2>`. |
| `StatTile.vue` | props `label`, `value`, `unit?`, `icon?`, `tone?: 'default' \| 'attention' \| 'danger' \| 'ok'`, `to?: AdminTarget`, `pressed?: boolean`; default slot = hint line; emits `click`. Button when `to` or a click listener is given. |
| `StatusChip.vue` | props `tone: 'ok' \| 'warn' \| 'danger' \| 'info' \| 'accent' \| 'muted'`, `icon?`; default slot = text. |
| `StatusLed.vue` | props `tone: 'ok' \| 'warn' \| 'bad' \| 'idle'`, `label` (screen-reader text), `pulse?`. |
| `EntityLink.vue` | props `section`, `id?`, `action?: 'create'`, `params?`; default slot = text. Real `<a href>` (hash) that calls `navigate`. |
| `EmptyState.vue` | props `icon?`, `title`, `text?`; slot `actions`. |
| `LoadError.vue` | props `message`; emits `retry`. |
| `SearchField.vue` | `v-model` string, props `placeholder`, `label` (aria). |
| `SegmentedControl.vue` | `v-model`, props `options: { value, label, count? }[]`, `label` (aria). |
| `SkeletonRows.vue` | props `rows?`. |
| `PageStamp.vue` | props `at` (epoch ms or a server timestamp), `label?` (default "Updated"). "Updated 14:32" before the Refresh button; renders nothing without a time. |
| `RefreshButton.vue` | props `loading?`, `disabled?`; `click`, `title` and `class` fall through. The one Refresh control of every page header (secondary, never primary). |
| `OneTimeKeyDialog.vue` | props `visible`, `title`, `secret`, `description?`; emits `update:visible`. Shows a freshly created key once: copy button with a visible result, closes only by "Done", asks before closing if never copied. |

Composables / pure modules:

- `src/data/adminNav.ts` — `AdminSectionKey`, `ADMIN_GROUPS`, `ADMIN_SECTIONS`, `AdminTarget`
  (`{ section, id?, action?, params? }`), `parseAdminHash(hash)`, `formatAdminHash(target)`.
- `src/stores/adminNav.ts` — Pinia: `current`, `pending: AdminTarget | null`, `go(target): Promise<boolean>`,
  `take(section): AdminTarget | null`, `href(target): string`, `register(handler)` (shell only).
- `src/composables/adminTarget.ts` — `useAdminTarget(section, handler)`: calls `handler(target)` when the section
  is mounted/activated/targeted and a pending target for it exists. Sections use it to open or highlight one entity.
- `src/composables/adminConfirm.ts` — `confirmDanger({ header, message, acceptLabel }): Promise<boolean>` on the
  app's single `ConfirmDialog`; `confirmAction({ …, icon? })` asks the same way with the ordinary primary button,
  for what can be taken back (Disable a key or a station, a test print); `dismissConfirm()` withdraws a question
  that is still open when its section is left.
- `src/data/adminTime.ts` — `formatWhen(iso)`, `relativeTime(iso, now?)` (server times are naive UTC).
- `src/stores/adminOverview.ts` — Pinia: `data: AdminOverview | null`, `loading`, `error`, `loadedAt`,
  `refresh()`; refreshed on shell mount, on return to Overview and every 60 s while the admin is open.
- `src/data/adminOverview.ts` — pure: `attentionRows(overview, printers, pings)` → rows
  `{ key, tone: 'danger' | 'warn' | 'info', icon, title, detail, target, actionLabel }` (server attention plus
  offline/faulted printers from the client ping results), `attentionBadge(rows)`, `printerWall(printers, pings, usage)`,
  `compactNumber(n)`.
- `src/api/client.ts` — one opt-in so an admin screen can force the admin token on shared catalogue reads
  (`api.get(path, { auth: 'admin' })`), default routing unchanged.

## Page pattern (every section)

1. Root is `<AdminPage>`; the section's own outer card and `<h2>` title go. Content sits in `<AdminPanel>`s.
2. Header: title, one-line purpose, then in this order `PageStamp`, `RefreshButton`, other secondary actions,
   and the one primary action (create) last. The button that commits a form repeats the words of the button that
   opened it ("Add station" → "Add station"; "New template" → "Create template").
3. Toolbar where there is a list: `SearchField` + `SegmentedControl` filters, client-side.
4. States are distinct: skeleton on first load, `EmptyState` with a call to action only after a successful empty
   load, `LoadError` with retry when the load failed (keeping the last good data), action errors next to the
   action (inline in the dialog, or a toast for row actions).
5. Data refreshes when the section is re-entered (`onActivated`, guarded against open dialogs and in-flight
   requests) and by a Refresh action.
6. Create/edit happens in a PrimeVue `Dialog` (`class="admin-dialog admin-touch"`) or right-side `Drawer`
   (`class="admin-drawer admin-touch"`) opened from the header action or the row — never an always-open form.
7. Related entities are `EntityLink`s; the section handles its own targets through `useAdminTarget`
   (`id` → reveal + highlight or open; `action: 'create'` → open the create form; `params` → apply filters).
8. Destructive actions go through `confirmDanger` with a header, the concrete impact and a danger button; known
   blockers are shown before the request instead of after it fails.
9. Headings: page `h1` (from `AdminPage`), panels `h2`, inside dialogs `h3`. Sentence case; buttons name the
   action ("Add station", "Save changes", "Delete printer").

## Overview (`components/admin/OverviewSection.vue`, key `overview`)

As in the mockup, top to bottom:

1. Header: "Overview", actions "Import labels" (→ `import`) and "Add printer" (→ `printers/new`).
2. Tiles: Printers online (`ready of total`; hint: offline / faults — from client pings), Printed today
   (`prints.last_24h.sent`; hint: errors, unknown), Labels loaded (`labels.total` compact; hint: disciplines in
   projects), Needs attention (badge count; `attention` tone when > 0). Tiles navigate.
3. Printer wall: every printer as a label-tape chip with its LED, state text and a second line from usage
   (disciplines served / "no template yet" / "FloorHub"); grouped Cable labels / QR labels; click → `printers/<id>`.
4. Needs attention: `attentionRows`, each with its action link. Empty: a calm "Nothing needs attention".
5. Latest prints (`prints.recent`): time, label text, discipline/template line, station + operator, status chip;
   link "Open history".
6. Recent imports (`imports.recent`): file, project › hall › discipline, rows, skipped, when; link "Open import".

Paints immediately from `GET /api/admin/overview`; printer state arrives separately from the existing ping calls.

### `GET /api/admin/overview` (admin only, DB only, read only)

```
{
  generated_at,
  projects: { total, halls, disciplines, require_rfid },
  labels: { total },
  templates: { total, unused },
  printers: { total, cable, qr },
  stations: { total, enabled, limited, login_required },
  integrations: { total, policies, scoped_keys, scoped_keys_enabled, legacy_keys, legacy_keys_enabled },
  prints: {
    last_24h: { attempts, sent, errors, uncertain, denied }, last_7d: { …same },
    by_day: [{ day: "YYYY-MM-DD", attempts, sent, failed }]   // 7 entries, zero-filled, UTC
    last_at,
    recent: [PrintRow]            // newest 8, any status
    recent_failures: [PrintRow]   // newest 5 with status != ok within 7 days
  },
  imports: { total, recent: [{ id, filename, uploaded_at, rows, skipped, discipline_id, discipline_name, data_hall_name, project_id, project_name }] },   // 5
  attention: [{ kind, severity: "warn" | "info", section, count, items: [{ id, name, context, count }] }]   // items capped at 20
}
PrintRow = { id, ts, status, error, printer_name, station_id, station_name, project_id, project_name,
             operator, label_kind, template_name, left_text, right_text }
```

`attention.kind` → `section`: `discipline_without_template`, `legs_missing_trunk_no`,
`trunk_discipline_without_template`, `rfid_not_configured` → `projects`; `cable_printer_without_template`,
`cable_printer_without_station` → `printers`; `template_unused` (info) → `templates`; `no_stations` (info),
`station_disabled` (info) → `stations`; `policy_unbound`, `integration_without_enabled_key`,
`policy_without_cable_default` (info) → `integrations`; `cart_uncertain`, `print_failures_24h` → `history`.
Buckets match History: sent = ok, errors = error, uncertain = uncertain + sending, denied separate.
Details, SQL approach, performance limits and the test list are in `map/backend.json` (follow it).

## Sections

For each section: do the **Must** items; then the **Should** items in order while verification stays green — skip
an item rather than leave it half done, and report what was skipped. Each section's map file lists the exact
problems (file:line), contracts and ideas; treat its `contracts` and `touchA11y` as binding.

- **Printers** — Must: page pattern; no 1200px forced width (table that fits, or cards below ~1100px); model shown
  in the list (not raw protocol codes); one status source for the list and the settings dialog; refresh on
  activation and a Refresh action; Used by as `EntityLink`s (templates, stations); delete with impact and blockers
  listed up front; test print asks first and names the template; dirty guard on the dialog + `canLeave`; targets
  (`id` → reveal/expand/highlight, `new` → open create). Should: filter All / Cable / QR / Needs attention;
  calibration awareness (warn before an edit that drops saved calibrations); QR button carries the printer to
  `#qr-labels?printer=<id>`. Keep the three regex anchors.
  Group by (added 2026-12-05): a "Group by" switch None | Project beside the filters. Project splits the list into
  sections, each a header with the project name and its count, then that project's rows as in the flat list (same
  columns, actions and details; the columns line up across sections and are drawn once at the top). The project of a
  cable printer comes from the disciplines it prints for (`usage.disciplines[].project`); a printer in several
  projects is in each section with a muted "also in <others>" beside its name (more than two others are counted),
  and its details open in one copy only. Order: projects by name, then "QR labels" (QR printers belong to
  integrations), then "Not used yet" (cable printers no discipline prints on), then "Not read yet" for a printer the
  last usage read did not cover. Filters and search apply inside the sections; header counts are after filtering and
  an emptied section is hidden. While the usage is loading or failed the list stays flat with a note saying why. The
  choice is kept per browser (`localStorage` `tds-admin-printers-group`) and said in the address in place
  (`#printers?group=project`, through the nav store's `settle`), so a link opens grouped. A link to one printer
  waits for the sections before it opens and flashes the row, so the highlight is not lost when they replace the
  flat rows. Asking for Printers again from the rail keeps `?group=project` and writes no history entry
  (`navigationAddsHistoryEntry`), so Back is never a copy of the page. Each section is a group
  named by its header ("XAI, 4 printers") holding a table of its own. Logic: `src/data/printerProjectGroups.ts`.
- **Templates** — Must: page pattern with real empty/loading/error states; list shows material, size, printers
  (default marked) and "Used by N disciplines" with links; delete confirm lists the disciplines instead of failing
  afterwards; refresh on activation; targets (`id` → open editor, `new`). Should: typography (font, sizes,
  auto-fit, alignment, sample text) inside the editor instead of a second modal, with rarely used groups
  collapsed — every field binding, validation and the saved payload unchanged; separate "Allowed printers +
  default" from a non-persisted "Test on" printer. `canLeave` contract stays.
- **Projects** — Must: page pattern; correct loading/empty/error states and errors scoped to the dialog/row that
  caused them; status chips per discipline (No template, No labels, N without Trunk#, Bundle, Legs/Trunks) with
  roll-ups on hall and project; search across project/hall/discipline with auto-expand; expansion remembered;
  refresh on activation; template names and import hints become links/actions; specific delete confirmations;
  targets (`id` = discipline → expand ancestors, scroll, highlight). Should: inline controls revert on failure;
  RFID as a chip + project settings dialog. Keep the plain-script exports and the forced-delete copy.
- **Stations** — Must: page pattern; create/edit in a dialog; cards (or rows) with status chip, printer chips with
  the default marked, project chips or "All projects"; the first-station warning only while there are no stations
  plus a confirmation on the first create; search; refresh on activation; projects loaded with the admin token;
  success via toast with outcome-specific text; printers/projects as links; targets. Should: quick
  disable/enable from the card with confirm.
- **Operators & reasons** (`lists`) — Must: page pattern; two panels (Operators first) with per-panel
  loading/empty/error; quick-add that keeps focus; duplicate handled (backend returns 409 with a clear message
  instead of 500; frontend pre-check); delete with confirm; refresh on activation. Backend allowed:
  `server/app/api/reasons.py`, `server/app/api/auth_names.py` (+ tests).
- **Import** — Must: page pattern; upload in a dialog/drawer from the primary action; "Replace existing labels"
  is not a silent destructive default — when on, the files that will be removed are listed and the button says so
  ("Replace N files and upload"); the upload result (replaced, duplicate legs, trunk rows left out, skipped) stays
  visible until dismissed; table with search and project/discipline filters, local times, Skipped column; refresh
  on activation; targets (`params.project`, `params.discipline` preselect; `new` opens upload). Should: group by
  discipline.
- **QR labels** — Must: page pattern as a two-pane workspace (form left, label plate + actions right, preview
  above the buttons); printer context (picker, live status, loaded roll when known); one outcome banner; proper
  states; printer preselected from `params.printer`. Keep `onActivated` loading and the intent logic.
- **Print history** — Must: page pattern; entries first (operator totals second, as a tab or second panel); the
  printed label text visible in the row; real columns (when, label, operator, station/printer, result) instead of
  a buried disclosure; filter by result with tiles that act as filters (backend: optional `status` parameter on
  `/api/history` and `/api/history/summary`, existing shapes unchanged); distinct loading/error/empty; refresh on
  activation with an "Updated" stamp; targets (`params.status`, `params.project`, `params.station`,
  `params.operator`). Backend allowed: `server/app/api/history.py` (+ tests). Update the injected identifier list
  in `tests/history-date-range.test.mjs` if needed.
- **Integrations** — Must: page pattern; real error messages (409s named) instead of one generic text; create
  integration and create key in dialogs; keys as rows with status; one-time key through `OneTimeKeyDialog`;
  project assignments as a readable list with the TDS project by name (link) and an explicit warning when not
  linked; printers as links; visible Refresh + refresh on activation. Should: integration cards instead of a
  native select.
- **Legacy API keys** — Must: page pattern; create in a dialog with the name conflict shown under the field;
  `OneTimeKeyDialog`; list with status chips, created/last used; separate states; refresh on activation; link to
  Integrations.

## File ownership (parallel work)

Shared files have one owner; everyone else reports a needed change instead of editing.

- Design system + shell (foundation): `src/style.css`, `src/assets/fonts/*`, `src/App.vue`, `src/pages/Admin.vue`,
  `src/components/admin/ui/*`, `src/components/admin/shell/*`, `src/data/adminNav.ts`, `src/data/adminTime.ts`,
  `src/data/adminOverview.ts`, `src/data/commandPalette.ts`, `src/stores/adminNav.ts`,
  `src/stores/adminOverview.ts`, `src/composables/adminTarget.ts`, `src/composables/adminConfirm.ts`,
  `src/api/client.ts`, `src/api/types.ts` (`AdminOverview` types), `src/components/ThemeToggle.vue`, their tests.
- Backend overview: `server/app/api/admin_overview.py`, `server/app/main.py`, `server/tests/test_admin_overview.py`.
- Each section: its `.vue` file(s) named in its map, its own new files, its own tests; plus the backend files
  named above for `lists` and `history`; `src/stores/printers.ts` belongs to Printers (public API unchanged —
  Print and Kiosk use it).

## Verification

- `cd frontend && npm test` and `npx vue-tsc --noEmit`; `npm run build` at integration points.
- `cd server && ../.venv/bin/python -m pytest -q`.
- Screenshots of the running app (dev server `http://localhost:5173`, API on a migrated copy of the dev DB):
  `node <scratchpad>/pw/shots.mjs <outDir> <sections> <widths> <themes>`; compare with the mockups and the
  "before" shots in `<scratchpad>/shots/before/`.
