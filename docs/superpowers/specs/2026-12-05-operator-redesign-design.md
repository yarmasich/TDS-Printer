# Operator redesign: Print, Kiosk and the two sign-in pages

> Mockups, drafts and screenshots used while building this were working files and are not kept in the
> repository (owner, 2026-12-05). Where this text names a mock-*.png, admin.html or operator.html, read it as
> the description around it; the built pages are the reference now.

Reference mockup (authoritative for look and proportions): `docs/superpowers/specs/operator-redesign/operator.html`
(open it in a browser; the pill at the bottom switches view and theme) and the PNGs next to it:

| View | Size | Files |
|---|---|---|
| Print on a desk, results and a batch | 1440 x 900 | `mock-print-dark.png`, `mock-print-light.png` |
| Print with a label that may have printed | 1440 x 900 | `mock-print-uncertain-dark.png`, `mock-print-uncertain-light.png` |
| Kiosk, results and a batch | 1024 x 768 | `mock-kiosk-dark.png`, `mock-kiosk-light.png` |
| Kiosk while typing (cable keypad) | 1024 x 768 | `mock-kiosk-keypad-dark.png`, `mock-kiosk-keypad-light.png` |
| Kiosk, one exact hit (its "Print 7.12" button is superseded: the button reads "Add to batch", see Owner decisions) | 1024 x 768 | `mock-kiosk-one-dark.png`, `mock-kiosk-one-light.png` |
| Kiosk, badge step | 1024 x 768 | `mock-kiosk-badge-dark.png`, `mock-kiosk-badge-light.png` |
| Station sign-in | 1024 x 768 | `mock-signin-dark.png`, `mock-signin-light.png` |
| Print on a phone | 390 x 844 | `mock-print-phone-dark.png`, `mock-print-phone-light.png` |

The mockup's CSS is the source of the sizes below. Its token values are copied from `frontend/src/style.css`.
The square in the brand position is a placeholder: the product mark is being redrawn separately and arrives as
`components/BrandMark.vue`.

Maps of today's code (behaviours, contracts, defects with file:line, ideas), one JSON per area:
`/private/tmp/claude-501/-Users-yaroslavmasich-Project-Cursor-TDS-Printer/98b51874-1187-480a-8055-5f09f72a7b4e/scratchpad/map-operator/`
(`print.json`, `kiosk.json`, `chrome.json`, `backend.json`, `tests-styles.json`, `ux-audit.json`). Treat their
`contracts` as binding. "Before" screenshots: `…/scratchpad/shots/before-operator/`.

File references are relative to `frontend/src/` unless they start with `server/`.

## Owner decisions (2026-12-05)

These override anything below that disagrees; the sections below have been edited to match.

1. **No direct print anywhere.** Every label goes through Add, then Print, on Print and on Kiosk alike. There is
   no Enter-Enter print, no one-tap "Print 7.12", no "Found, not added" rows. A second Enter in the search field
   may add the hits (it is the bulk Add button by keyboard); it never prints. Printing is always the batch's
   Print button or Ctrl+Enter.
2. **Keep this device signed in: yes, for Print and Kiosk.** Up to the token's 30 days, or until an administrator
   disables the station or changes its password. The checkbox on the sign-in page starts ticked.
3. **Server changes 1, 2, 3 and 5 are in this release** (idempotent add, batch add, search time budget, reprint
   across tablets). Change 5 adds an Alembic migration: back up the database before migrating, on dev and on
   prod. Changes 4 and 6 are not in this release.
4. **Print asks for a site first**; searching a whole project is an explicit choice in the site switcher.
5. Decided by the lead and not questioned by the owner: kiosk controls ask for confirmation (the password lock
   stays a Should); kiosk idle reset after 2 minutes; "cart" is called "batch" in the interface. The tablets,
   wall panels and badge readers on site are not known: nothing device-specific is verified.
6. **Owner requests while building (2026-12-05), already built in the shell (unit A files):**
   - Wide screens: the operator frame is one centred column of at most 1840px, as the admin's bar and page.
   - A desk window 1200px or wider gets two panes and floating chrome in either orientation
     (`MEDIA.twoPanes` = `(min-width: 1000px) and (orientation: landscape), (min-width: 1200px)`,
     `MEDIA.floating` = `(min-width: 1200px) and (pointer: fine)`): a tall browser window on a monitor had
     been given the portrait-tablet layout.
   - On desk Print (`layout.desk`, not Kiosk) the station menu's contents sit in the bar itself, no menu button:
     after the destination chip a small status pill for each other printer the station may use
     (`otherPrinters`), and on the right Recent, Print | Kiosk, Admin, theme, full screen, the station's name and
     Sign out (with its confirmation). Under 1600px those actions become icons (words kept for screen readers and
     in tooltips), and under 1920px the other printers show their LED only, so the site and printer chips keep their room.
   - Everything that opens from the bar (station menu on tablet and Kiosk, the site switcher, the printer
     details) is a popup under its button (`OpSheet placement="menu"`, `sheetPlacement`), except on a
     phone-width window (under 700px), where it is a bottom sheet. Other sheets keep "auto".
7. **Owner review of the half-built Kiosk (2026-12-05, 10:50, desk browser window about 1716 x 1830, light theme),
   "в режиме киоск как то не очень".** What was on screen: the new bar, the red notice row, the OLD navy kiosk bar
   ("TDS Print", site pill, "offline" badge, Auto, Sign out) and the new Find and batch panes, with the whole
   page scrolling. Unit E and the integration step must leave none of this, and the review must check each:
   - **One header.** The old kiosk bar goes entirely; the operator bar is the only bar. Its jobs (site, theme,
     full screen, leave kiosk, sign out) live in the operator bar and the station menu as specified.
   - **A printer fault is said once.** It was on screen four times (bar chip, notice row, old bar badge, the batch
     group's "Check its power and network, then check again." with its own Check again). The sentence and the
     single "Check again" belong to the notice row; the chip and the batch group show the LED and the state word
     only. A batch group may add one short line only when it is what blocks Print.
   - **The page never scrolls** on Kiosk or Print at any size; only the result list, the batch list and sheets do.
   - **One result is not stretched to the pane's height.** For one hit (25.2) the hero card filled ~1500px: the
     left and right label texts and their two previews were spread down the pane with large empty gaps. The hero is
     as tall as its content, top-aligned: the number, Add, then the two ends side by side with their previews
     beside them (not hundreds of px below), compact; the rest of the pane stays empty below it.
   - **"Nothing to print yet" sits at the top of the batch pane**, under the printer groups, not floating in the
     middle of a tall empty pane.
   - **Recent ("Sent from this station")** showed bare numbers ("170", "1") with "Sent 2 to WS1": each row must say
     what was printed so it can be recognised (cable number with its discipline, or the label's first line when
     there is no number), plus time and result.
   - Check every view at a tall desk window (1716 x 1830) as well as the listed sizes.
   - **"How to type" is a hint, not buttons** (owner, 12:20): the four examples (7.12 one leg, 7.1-12 a range,
     7.1,3,5 a list, 7.* whole trunk) are plain text in StartPanel (a `dl`), nothing to press. Done in
     StartPanel.vue; PrintPanel's `@example` listener is now unused and can go with StartPanel's declared emit.
   - **No "Sent from this station" list on the start screen** (owner, 12:30): what the station sent, with Print
     again, lives only under Recent in the bar (RecentDrawer). Removed from StartPanel.vue; `startTitle` and
     `recentRows` in data/findPane.ts (and their tests) are now unused and can go. Recent rows must still say what
     was printed (see above).
   - **One hit: the two ends side by side, each shown as its sticker only** (owner, 12:40, "лево и право в одну
     линию, просто лейбу с текстом"): ResultHero is as tall as its content; under the number and Add, "Left end"
     and "Right end" with their Matched marks sit in two columns, each over its rendered sticker (up to 360px
     wide, so the printed text reads); the separate mono text lines are gone (kept hidden for screen readers).
     One column under 700px. Done in ResultHero.vue. Then (owner, 13:00, "when it is one, it is huge"): the
     hero's stickers are cropped to the text area like the rows (`crop="text"` through StickerStage), at most
     420 x 170, the plate hugging the sticker; the card is about 330px tall on a desk.
   - **Result rows show both ends as sticker pictures** (owner, 12:50, chose "Картинки этикеток" over text tiles
     and one-line rows): ResultRow draws Left and Right side by side as the rendered sticker cropped to the
     template's text area (`StickerPreview crop="text"`), so the print reads; the label's lines stand in the same
     frame until the picture arrives or if it cannot. A row loads its picture only once it is on screen
     (IntersectionObserver, the shared queue of two). A press on a picture opens the large sticker (PreviewSheet);
     the separate "Sticker" link is gone; Right arrow still opens it from the keyboard. Desk: number | two
     pictures | chips | Add. Touch, kiosk and phones: number and Add on top, the two pictures across the row
     under them. Done in ResultRow.vue and StickerPreview.vue.
   - **The station sign-in page names no project or site** (owner, 14:50): the "After sign-in: Print · Nscale ·
     16K-EW-LS. The 3 labels in the batch are kept." line is gone; only the reason stays. tds-op-return keeps the
     mode and the typed query only (no site, no batch count). targetLine, returnSite and siteLine were removed.
   - **A printer's state is said in the bar** (owner, 15:00, "статус в трех местах"): an empty batch is only
     "Nothing to print yet" (no printer group); a group with labels shows the printer's name, LED and count, and
     its state word only when that printer holds the print (a fault). Done in batchPane.ts and BatchPane.vue.
   - **Printing is green; other printers are named** (owner, 15:10, "yellow in two places, green in the middle"):
     operator LEDs show printing and busy as green, as the admin does; only low supplies are amber (operatorShell
     ledFor, which also takes the pill label). The bar names up to two other printers; more become one
     "N printers" pill with the worst LED (barPrinters, worstLed). Supersedes the "LED only under 1920px" rule.
   - **A printing printer's LED blinks** (owner, 15:20): ledFor returns pulse for printing and busy; StatusLed
     blinks a lit LED that pulses (1.1 s), keeps the ring for an unlit one (checking), and stands still with the
     ring under prefers-reduced-motion.

## Intent

Print (`/`), Kiosk (`/kiosk`), the station sign-in (`/login`) and the admin sign-in (`/admin/login`) still wear
the old product: a navy gradient header, white cards, green buttons, toasts. The admin was rebuilt in a new
language; the owner wants the operator side rebuilt to match and to work better ("more logical, more advanced,
more modern"). These pages are the product: operators use them all day at a desk, a tablet or a wall panel, often
with gloves, sometimes with a badge reader. Speed, legibility and never printing the wrong label or a duplicate
matter more than decoration.

## Goals

1. One page for Print and Kiosk: a **Find** pane and a permanent **This batch** pane, in the admin's language.
2. The label can be read before it is added: cable number large, both ends as text, the real sticker one tap away.
3. The batch is the only place that sends. It always says what will print, where, and how many, before the tap.
4. Every outcome stays on screen in plain words with one next step. No toasts on operator pages.
5. The three common jobs take fewer actions (see "Actions per job").
6. A shared tablet is safe: keypad instead of the system keyboard, idle reset, leftovers flagged, leaving the
   kiosk asks first, a badge scan cannot miss.
7. A lost session or an unreachable server explains itself.

## Non-goals

- No change to how a label is rendered, routed or sent, to the cart and claim rules on the server, or to RFID.
- No new runtime dependency, no service worker, no hosted font or script (CSP: `script-src 'self'`,
  `font-src 'self'`, `worker-src 'none'`).
- Four additive server changes are part of this release (see "Server changes"); one of them adds a migration.
- The admin area is not restyled. The admin sign-in page gets a new template and nothing else.

## How the three proposals were combined

Three designers proposed from three angles: speed (command line, Enter-Enter), touch (console with a keypad and a
dock), confidence (a permanent batch pane, outcomes that stay). All three converge on rows instead of picture
cards, one bar, remembered site, an in-batch stepper, live progress and persistent results. Structure comes from
**confidence**; the fast paths from **speed**; the keypad, glove rules and badge step from **touch**.

| Question | Decision | Chosen over, and why |
|---|---|---|
| Page structure | Two panes: Find, and a permanent "This batch" pane with the only Print button (confidence). | A bottom dock with a sheet (touch): a hidden batch is where duplicates and leftovers hide. A fixed tray without attention blocks (speed): no home for results. |
| Kiosk at 1024 x 768: keypad or batch in the right column | Batch stays on the right. The keypad lives in the Find pane and shows whenever there are no results (typing clears results today, guard ui-7, so the two never need the same space). | Keypad permanently in the right column (speed, touch): it pushes the batch into a sheet on the one screen where a shared batch matters most. |
| Results | Rows in one panel: number, caption, every line of the matched end, action cell (all three). | Lazy sticker thumbnails in every row (touch, confidence): a PNG per row from the one server process that also prints, for a picture too small to read. A "Sticker" link opens the real preview; a single hit shows it at once. |
| Label text face | System monospace for the label's own lines (speed). | Barlow (confidence): it has no slashed zero and I/l are alike; the text is the literal print content and the printed face is monospace too. Numbers stay Barlow Semi Condensed. |
| Printing without an Add step | **None (owner decision).** Add, then Print, everywhere. A second Enter may add the hits; it never prints. | Enter-Enter print (speed) and a one-tap "Print 7.12" (touch): the owner chose the deliberate two-step path. |
| Limits | One in-place question above 20 labels (`REVIEW_OVER`), on Add and on Print. | A direct-print limit: there is no direct print. |
| Feedback | Blocks in the batch pane plus a last-batch strip; the bottom bar takes the tone on narrow screens (confidence, speed). | Bands in a dock (touch): same content, but it competes with the Print button for the same strip. |
| Result words | Sent / Not sent / Unconfirmed, the admin's own (`components/admin/history/HistoryTiles.vue:32-34`, `data/qrWorkspace.ts:382`). Never "Printed". | "Held" (speed): a second vocabulary. |
| Tone of "may have printed" | Warning tint with the orange attention edge, pinned, cannot be dismissed without an answer. | Red (speed, touch): red is for the printer fault itself; the admin marks Unconfirmed as attention. |
| Printer fault before the tap | Soft hold: the button gives way to the remedy and "Check again", with a quiet "Send anyway" (confidence). Unknown, busy and low supplies never hold. | A hard block (touch): the page's reading is up to 20 s old and the server makes the real check. No hold (today): the remedy is invisible. |
| Kiosk controls | Behind the "…" menu; Change site, Leave kiosk and Sign out each ask through the confirm helper, focus on the safe button, confirm inert for 600 ms. An optional password lock is a Should. | Press-and-hold of 0.7 s (speed) or 2 s (confidence): gloves, no discoverability, and by the proposal's own words "friction, not a lock". |
| Surfaces | The admin's glass panels over the admin's backdrop, on every operator page. `backdrop-filter` off on touch and kiosk. | Everything opaque (touch): in this layout panes scroll inside themselves, nothing scrolls under chrome, so the 3.26:1 glass-over-plate case cannot occur and the existing contrast test already proves text on glass over the backdrop. The costly part is the blur, and that is what is switched off. |
| Search with no site | A site is asked for first; a wider scope is an explicit entry of the site switcher ("All of Nscale"). Wider results are grouped and every row carries an orange discipline chip (owner confirmed). | Forbidding it (touch): it is an existing behaviour. Leaving it implicit (today): one tap from "Add displayed (500)". |
| Operator and reason memory | Kept for the browser session, per station and mode; the kiosk idle reset clears them. | Remembered for good (speed, touch): the next shift prints under the last person's name. |
| Printer choice | Asked once per station and template, shown on the group and on the Print button, sent as `printer_choices` every time, re-validated on every print. | Asked on every print (today, StickyCart.vue:73-74): three taps per batch for nothing. This relaxes guard ui-5 on purpose; the choice is never silent. |
| Word for the cart | "Batch" in the interface (the badge dialog already says "print this batch"). Store names, routes and bodies unchanged. | "Tray" (speed): it is the printer's part. |

## Hard constraints

From the maps; each must survive the rebuild.

### Tests that pin source text

- `pages/AdminLogin.vue`: `tests/operator-auth-ux.test.mjs:41-44` cuts the block between the literal
  `<script setup lang="ts">` and `</script>`, strips single-line imports and runs it with `ref`, `onMounted`,
  `useAuth`, `useRouter`, `useRoute`, `ApiError` only. Keep the path, that opening tag, every import on one line
  ending in `;`, and top-level `submit`, `username`, `password`, `loading`. Nothing else may be evaluated at top
  level: no `computed`, `watch`, `useTemplateRef`, `useTheme`, `defineOptions`, `document`. Template and style
  are free. Do not run a formatter over it.
- `style.css`: the first literal `:root {` and first `.tds-dark {` are the token blocks, each closed by `}` at
  column 0; every existing `--tds-*` value stays as it is. The literal `html.tds-admin {` block keeps
  `--tds-ink-3: var(--tds-glass-ink-3);` and `--admin-page-muted: var(--tds-…);`. In a selector list
  `html.tds-admin` must come last. No earlier text, even a comment, may contain `.tds-dark {`.
  `--tds-chrome*` and `--tds-stage-*` stay declared (three test pairs name the chrome tokens).
- Layers stay `theme, base, primevue, utilities` (style.css:11, main.ts:58). Every `.p-` class named in a new
  rule is added to the stale-selector list (style.css:56-72).
- `stores/theme.ts`: `apply()` may only call `document.documentElement.classList.toggle`; one `matchMedia` listener.

### Contracts that keep their shape

- Routes and names: `/` print, `/kiosk` kiosk (`meta.kiosk`), `/login` station-login, `/admin/login` admin-login,
  `/admin` admin. The three hard-coded copies of the operator paths stay in step: the router guard
  (router/index.ts:38-43), the 401 handler (api/client.ts:107-111), `StationLogin.destination()`
  (pages/StationLogin.vue:13-16).
- `PrintPanel` stays the `/` component and the kiosk's child: `<PrintPanel kiosk class="kiosk-print" />`
  (pages/KioskPanel.vue:389); prop `kiosk?: boolean`, one root element that accepts a class.
- Storage keys and shapes: localStorage `tds-kiosk-context` `{projectId, disciplineId}`, `tds.sid.print`,
  `tds.sid.kiosk` (+ `.station.<id>`), legacy `tds.sid`, `tds-theme`; sessionStorage `tds-station-token`,
  `tds-station-id`, `tds-admin-token`. Tablets in the field hold them. New keys are additive.
- Store and module exports with their tested behaviour: `useCart(scope)` (`fetch`, `add`, `addMany`, `remove`,
  `clear`, `printPolicy`, `printAll`; state `items`, `loading`, `printing`, `error`, `revision`, `printTicket`),
  `useSession`, `useStationAuth` + `eligiblePrinters`, `stationPrinter`, `needsPrinterChoice`, `useKiosk`,
  `useRfidPrint(getPolicy, print)` → `{open, code, error, checking, submitting, ready, busy, start, submit, close}`,
  `useLatestResource`, `pillFor` and every pill string, `printFailureDetail`, `createPreviewQueue`,
  `offersTrunk`, `operatorDisciplines`, `trunkCaption`, `startVisibleInterval`, `api` and its token routing.
  `tests/state.test.mjs`, `rfid-print.test.mjs`, `station-auth.test.mjs`, `trunks.test.mjs`,
  `printer-pill.test.mjs`, `print-result.test.mjs`, `label-preview.test.mjs` stay green **unchanged**.
- Request bodies: `POST /api/cart {sid, label_id, trunk}`; `POST /api/cart/print {sid, operator, reason}` plus
  `printer_choices` only when a choice applies and `rfid_code` only on the badge path; `DELETE /api/cart/{id}?sid=`;
  `DELETE /api/cart?sid=`; `GET /api/cart/print-policy?sid=`. `POST /api/print` stays unused by these pages.
- Token routing is by URL pattern (api/client.ts:26-60): a new operator route must sit under `/api/cart` (station
  token) or it is sent with the admin token and fails on a tablet. Nothing new under `/api/printers`
  (server/tests/test_access_security.py:147-164).
- One `<Toast>` and one `<ConfirmDialog class="tds-confirm-dialog">` in App.vue, shared with the admin.
- Ids that password managers and existing scripts key on stay on the surviving elements: `station-user`,
  `station-pass`, `admin-user`, `admin-pass`, `rfid-scan`, `search-help`, `kiosk-project`, `kiosk-discipline`,
  `kiosk-bundle`. Class hooks `print-panel`, `print-panel--kiosk`, `search-input`, `find-btn`, `print-all-btn`
  stay on the root, the search input, the Find button and the Print button.
- Label previews stay on the non-flipping `--tds-stage-*` plate in both themes.

### Print guards that must be ported one by one

They live in `components/print/StickyCart.vue` and no test reads that file. Port them into
`composables/useBatchPrint.ts` with node tests **before** any markup changes.

1. Entry guard: nothing queued, a row printing, a run active, preparing, or choosing a printer → return
   (StickyCart.vue:67).
2. Station re-check before every print; "Sign in to this station before printing." (:70-71, :55-56).
3. Cart re-read before every print (:72).
4. Printer choices are explicit: `templatesToChoose` (:34-46) and `choicesComplete` (:47-49). New: prefilled
   from the remembered choice when it is still eligible in the fresh cart; otherwise asked.
5. One policy read and one print per press through `useRfidPrint` (:51-58, :83-89); the scan field is refocused
   after each attempt (:60-64); the dialog cannot close while busy.
6. `cart.printAll(operator, reason, rfidCode, printerChoices)` and nothing else sends (:93).
7. Search is cleared only when at least one label was sent (:105, :115; pages/PrintPanel.vue:234-236).
8. Print, Clear and Remove disabled while printing or scanning (:182, :190, :253, :265, :270).
9. Removing a label that may have printed, or clearing a batch that holds one, says so first (:127-143).
10. The store's own rules are untouched: locks, print ticket, queued rows become uncertain when the cart cannot
    be re-read (stores/cart.ts:82-112).
11. Results belong to what is on screen: any change of site or query clears them at once (PrintPanel.vue:141-158).
12. Add-all adds only displayed hits that are not in the batch (PrintPanel.vue:77-86).

The page never retries a print, never re-adds without a tap, and never prints from history text.

### Never-print rule for checks

The dev data describes real office printers. No check may click Print against the dev API or call
`POST /api/print*`, `/api/cart/print`, `/api/v1/print*`, `/api/printers/*/test`, `/api/qr-labels*`. Flows that
need a print intercept it (`page.route('**/api/cart/print', r => r.fulfill({ json }))`) and assert on the request
body. Never change a printer's IP or port. Station accounts created for a check are named `zz-…` and disabled
afterwards.

## Shared language, and how it is shared in code

### Taken as is

- Tokens, the glow backdrop, glass panels, radii by rank (bar 16, panel 18, side pane 22, control 11, chip 999).
- Barlow 400/500/600 for text; Barlow Semi Condensed 600 for cable numbers, counts, headings and the brand;
  sentence case; `tabular-nums` for every number. No all-caps labels ("CONTEXT", "OPERATOR", "USERNAME" go).
- Colour roles: sky is the action and PrimeVue's primary (ends the 2.54:1 emerald button). Orange
  `--tds-selected` is "you are here" (the site chip, the row Enter will act on) and attention (unconfirmed edge,
  the Recent count). Green, amber and red are state only.
- Kit, imported in place from `components/admin/ui/`: `StatusLed`, `StatusChip`, `SegmentedControl`,
  `EmptyState`, `LoadError`, `RefreshButton`, `SkeletonRows`; `confirmDanger` / `confirmAction` /
  `dismissConfirm` (`composables/adminConfirm.ts`, focus starts on Cancel); `ThemeToggle variant="glass"`;
  `BrandMark`.
- The label-tape chip of the admin's printer wall (rounded on the right, a 4 px coloured edge on the left) is
  the shape of the site chip (orange edge), the destination chip and each printer group in the batch (LED edge).

### Mechanics

- `html.tds-admin` stays the one skin scope. It is written on `<html>` in `index.html` for every route and the
  class toggle in App.vue:41-46 goes (the admin shell decision at App.vue:36-40, `opensOnAdmin` and
  `isAdminShell`, stays). This removes the one-frame flash on a hard load and needs no test change.
- Two more classes on `<html>`: `tds-operator` on `/`, `/kiosk`, `/login`, `/admin/login` and `tds-kiosk` on
  `/kiosk`. They are set before first paint by `public/boot.js` from `location.pathname` and kept in step by
  App.vue on navigation.
- Operator rules are one block at the very end of `style.css`, written as `html.tds-admin.tds-operator { … }`
  and `html.tds-admin.tds-operator.tds-kiosk { … }` (the form the tests-styles map verified against both
  regexes). **The block sets sizes and `--admin-blur` only. It must not re-point any `--tds-*` colour token**:
  the contrast test cannot see such a change.
- The page root of each operator route carries the existing `.admin-backdrop` class (style.css:1020-1034, the
  fixed glow layer). It must not get a `transform`, `filter` or `contain`, and the opaque background that
  `.kiosk-root` paints over it today (pages/KioskPanel.vue:394-398) goes.
- `public/boot.js` replaces the inline script of `index.html:25-35` (refused by the production CSP today): it
  mirrors `resolveDark()` and sets the three classes. `theme-color` becomes two media-qualified meta tags.
- The one `<Toast>` gets a fixed `position="bottom-right"` on every route (changing the prop after mount is what
  leaves the dead 400 px strip on `/kiosk`) and its empty container gets `pointer-events: none`. Operator pages
  do not call `useToast()`.

### Changed for operators, and why

| | Desk (fine pointer, 1100 px and wider) | Touch (coarse pointer or under 1100 px) | Kiosk (always touch) |
|---|---|---|---|
| Body text | 16 | 16 | 17 |
| Control height | 48 | 48 | 56 |
| Search field / text | 64 / 26 | 64 / 26; 56 / 23 under 600 px | 72 / 30 |
| Cable number in a row | 30 | 30; 28 under 600 px | 34 |
| Label text (monospace) | 14 / 20 | 14 / 20; 13 / 19 under 600 px | 15 / 22 |
| Print button | 76 | 64 in the bottom bar; 56 under 600 px | 84 |
| Keypad key | none | 84 x 76 | 84 x 76 |
| Bar | 56 | 52 on a phone | 56 |
| Gap between neighbouring targets | 8 | 8 | 8 to 12 |

- Sizes apply by width as well as pointer, because a wall panel can report a fine pointer (today's rule at
  PrintPanel.vue:112, kept). The admin's 44 px on coarse pointers only is not enough for gloves.
- `--admin-blur: none` on touch and kiosk, for dialogs, sheets and select overlays too; those overlays use the
  opaque `--tds-surface`. On a desk the bar and overlays keep the admin's blur.
- **Layout rule that replaces a new contrast token**: the page never scrolls. The bar, the Find pane and the
  batch pane (or the bottom bar) are rows of a `100dvh` shell and lists scroll inside their own panel, so no
  label plate or text ever passes under chrome.
- State colour never sits on the bare backdrop (light theme: danger 3.99:1, ok 3.38:1). Errors, holds and
  results are a chip or a panel. `--tds-ink-4` is not used for text. An LED is never the only signal: a word
  sits beside it.
- Label text is set in `ui-monospace, "SF Mono", "Cascadia Mono", "Roboto Mono", Menlo, Consolas, monospace`.
  No font file is added. The cable number found in the text is marked with the accent tint.
- Every button has a word, except Remove (x) and the stepper's minus and plus, which carry `aria-label`s.
  Nothing depends on hover, long press, swipe or drag. `touch-action: manipulation`; `overscroll-behavior: none`
  on the shell so a pull cannot reload the kiosk.
- A control that appears under a finger is inert at first: confirm buttons, "It printed", "It did not print" and
  the Print button after its label changes ignore input for 600 ms (`CONFIRM_INERT_MS`).
- Motion: the sending bar, the sheet slide, one flash of a new batch row. None under `prefers-reduced-motion`.
- The Barlow subset has no arrow glyphs and no Cyrillic: "to" is a word, icons are PrimeIcons.

Should, same change as the bar: extend `tests/theme-contrast.test.mjs` with a light list for what these pages
paint (ok on ok-soft, warn on warn-soft, danger on danger-soft, accent-ink on accent-soft-hover, white on the
light primary `#0369a1`).

## Shell

```
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ [▢] TDS Printer  ▌Nscale · 8k&16k · 16K-EW-LS ▾  ▌● Printer Test 150  Ready ▾   Recent  Admin  ◐  Plano1 ▾ │
├───────────────────────────────────────────────────────────┬────────────────────────────────┤
│ [ 7.1-12                                      x ] [ Find ] │ This batch   5 labels    Clear │
│ Legs 7.1 to 7.12 · 12 of 12 found     Enter adds the 9 left│ ▌● Printer Test 150  Ready   4 │
│ ┌───────────────────────────────────────────────────────┐ │   7.1  EH1B-R08 | U.12 | …   x │
│ │ 12 found  (3 in batch)        [Add with trunks][Add 9] │ │   7.3  EH1B-R08 | U.12 | … x2 x│
│ │ 7.1   EH1B-R08 | U.12 | swp49s1    Sticker  [- 1 +]    │ │ ▌● WS1  Ready               1 │
│ │ ▌7.4  EH1B-R08 | U.12 | swp50s2    Sticker  [ Add |v]  │ │   7    Trunk · EH1B-R08 - …  x │
│ └───────────────────────────────────────────────────────┘ │ [Operator ▾]      [Reason ▾]   │
│ ● Last batch 10:42 · 6.1 to 6.12 · Sent 12    Print again  │ [ Print 5 labels               ]│
└───────────────────────────────────────────────────────────┴────────────────────────────────┘
```

App.vue renders no header on operator routes: `<RouterView />`, the Toast and the ConfirmDialog. The page owns
its bar, because the bar shows page state (site, destination, recent).

`pages/PrintPanel.vue` root (`class="print-panel"`, `print-panel--kiosk` in kiosk mode) is a `100dvh` column:
`OperatorBar`, an optional notice row, then the body.

Layout is decided by the viewport, sizing by pointer and width:

| Rule | When | Effect |
|---|---|---|
| Two panes | width 1000 px or more and wider than tall | Find left; batch pane right, 408 px from 1280, 360 px below. |
| One column | otherwise | Find fills the screen; the batch is a bottom bar (76 px plus the safe-area inset; summary left, Print right) that opens `BatchSheet`. |
| Floating chrome | two panes, 1200 px or more, fine pointer, not kiosk | 16 px gutters, bar radius 16, batch pane radius 22 (the admin shell mirrored: its rail is on the left, the batch is on the right). |
| Docked chrome | otherwise | Full-bleed bar and batch pane with a hairline edge, `--admin-overlay` fill, no blur. |

### OperatorBar (`components/operator/OperatorBar.vue`)

One row, never wraps (today: 145 px on a portrait tablet, 193 px on a phone). Padded with
`env(safe-area-inset-*)`. Replaces the header in App.vue:56-110 and the kiosk bar in KioskPanel.vue:261-303.

Left to right:

1. **Brand.** `BrandMark` 32 px, "TDS Printer", and the area under it: "Print" or "Kiosk", as the admin rail
   carries "Admin". One spelling everywhere ("TDS Print" goes). Under 700 px only the mark.
2. **Site chip** (tape, orange edge): "Project · Hall · **Discipline**". Print: a button (`Ctrl+K` / `Cmd+K`)
   that opens `SiteSwitcher`. Kiosk: plain text with a lock icon, not a button. Nothing chosen: a filled
   "Choose site". Wider scope: "All of Nscale" on a warning chip. Saved site gone: "Site unavailable" on a
   danger chip. It takes the free width and truncates the project and hall first; under 700 px it shows the
   discipline only.
3. **Destination chip** (tape, LED edge): `StatusLed`, the printer this site prints on, and the state in words
   at 15 px. Wording comes from `pillFor()` through a new additive export `stateWord(pill)` in
   `data/printerPill.ts` (existing outputs untouched): `cover open` → "Cover open", `no labels` → "No labels",
   `printer error` → "Printer error", `offline` → "Offline", `busy` → "Busy", `printing` → "Printing",
   `online · 4 ms` → "Ready", `Ready · ribbon low` → "Ready · ribbon low", `unknown` → "Not checked",
   `checking…` → "Checking". Variants without a printer: "Choose printer" (warning), "No printer for this
   station" (danger), "No template" (danger). Tap or Enter opens `PrinterSheet`. Under 700 px: LED and state word.
4. **Recent**: opens `RecentDrawer`. Carries an orange count while anything is unconfirmed or not sent.
5. Desk only, 1200 px and wider: **Admin** as a quiet link, shown only when an admin token exists, and the theme
   button (`ThemeToggle variant="glass"`), as in the admin top bar.
6. **Station menu**: the station's display name with a chevron (Print) or "…" (Kiosk). Under 700 px a "…" button
   that also holds Recent.

`SiteSwitcher` (Print only; `OpSheet`): one filterable list, project headers with their disciplines as
"Hall / Discipline" rows (48 or 56 px) showing label count and printer with LED, or "no template". Linked trunk
disciplines stay hidden through `operatorDisciplines()`. Each project also has "All of <project>", and the list
ends with "Everything this station can see". Arrow keys and Enter; focus returns to the search field. The
choice is saved in localStorage `tds-print-context.station.<id>` as `{projectId, disciplineId}` (`null` for a
wider scope) and validated against `GET /api/projects` and `/api/disciplines` on load; an invalid one is dropped
and the chip reads "Choose site".

`PrinterSheet`: the printer's name, LED and state; the remedy sentence that today exists only as a hover title
(`pill.title`, for example "Close the printhead, then print."); supply warnings as chips; "Checked 14:32" and
"Check now" (one `pingOne`); then every printer this station may use with its LED, and, where a template has
several eligible printers and no station default, the choice for that template (same control as in the batch).

`StationMenu` (Print): station name and username; "Prints on" with the allowed printers and their LEDs; project
scope ("All projects" or the list); "Switch to Kiosk" (a `RouterLink`; the current mode carries `aria-current`);
Theme as `SegmentedControl` Auto / Light / Dark; Full screen; "Admin" or "Admin sign-in"; and last "Sign out of
this station…". Kiosk: "Change site…", Full screen, Theme, "Leave kiosk mode…", "Sign out of this station…";
no admin link.

Notice row (under the bar, only while something is wrong with the place; one message and one button, on an
opaque soft tint; priority top down):

| Condition | Text | Button |
|---|---|---|
| No answer from the server while working | "No connection to the print server. Retrying…" | Try now |
| The site's printer reads cover open / no labels / printer error / offline | "Printer Test 150: cover open. Close the printhead." (the remedy from `pill.title`) | Check again |
| Supply warning | "Printer Test 150: ribbon is running low. Printing works." | Dismiss (for this session) |

What the chrome map says a shared header must keep is kept: it stays out of the admin shell and the pre-router
`opensOnAdmin` decision stays; the way between Print and Kiosk with the current one marked; a way into the admin
that reflects the admin token; the station's identity and a sign-out through `stationAuth.logout()`; the theme
control; for the kiosk the site, the live printer state with its three warnings and "No template", full screen,
and a confirmed exit that keeps the site.

## Print page

### Find pane

Top to bottom: search row, read-back line, results (or the start panel), last-batch strip.

**Search row** (`SearchBar.vue`). One `<input class="search-input" aria-label="Search cable labels">`
(autocomplete, autocapitalize, spellcheck off; `enterkeyhint="search"`) with a clear button, and
`<button class="find-btn">Find</button>` beside it. Find is the filled sky button while the text has not been
searched and a quiet button once results are shown, so the eye moves on to Add and Print.

- Desk: focused on load, after every add, remove, print and closed sheet, and when a printable key is pressed
  while nothing editable has focus (type-anywhere).
- Touch: focused too, with `inputmode="none"`, so the system keyboard stays closed and a hardware keyboard or
  wedge scanner still types. `CableKeypad` is the input; its "abc" key sets `inputmode="text"` and refocuses for
  a text search, "123" returns. This replaces the never-focus rule at PrintPanel.vue:112-113.
- Bundle-mode disciplines: a "Bundle" button at the start of the row (`id="kiosk-bundle"` in kiosk mode) opens a
  list of "#12 · 36 labels" (`GET /api/labels/bundles`); choosing one loads `by-bundle`; typing clears it, as today.

**Cable keypad** (`CableKeypad.vue`, touch only). Keys `7 8 9 ⌫ / 4 5 6 - / 1 2 3 , / . 0 * abc`. It covers the
whole grammar: `7.12`, `7.1-12`, `7.1,3,5`, `7.*`. Shown in the Find pane whenever there are no results; with
results on screen, tapping the field or its "123" button raises it over the list (the first key clears the
results anyway). In one column it docks above the batch bar. Keys write into the input; they never search.

**Read-back line** (`ReadbackLine.vue`, `id="search-help"`), two halves.

- Left, how the text is read, from `data/queryReadback.ts` with no request: "Leg 7.12", "Legs 7.1 to 7.12 ·
  12 cables", "Whole trunk 7 with its legs", "Text search", "Type at least 2 characters", "7-3 is not a range:
  it will be searched as text", "6,000 cables: the limit is 5,000". After the search the server's `expanded`
  list is the truth: "12 of 12 found in 16K-EW-LS", or on a warning chip "10 of 12 found · missing 7.11, 7.12".
- Right, desk only, what the keys do next: "`Enter` finds", "`Enter` adds 7.12", "`Enter` adds the 9 left ·
  `Ctrl+Enter` prints the batch", or on a warning chip why Enter will not add ("Answer for 7.12 first: it may
  have printed"). Enter never prints.

**Start panel** (before any search, desk and one-column): the grammar as four tappable examples and "Sent from
this device" (the last five batches with "Print again"). On the kiosk the keypad takes the left of this space
(`mock-kiosk-keypad-*.png`).

**Results** (`ResultList.vue`, one glass panel that scrolls inside itself).

Header: "12 found"; chips "3 in batch", "1 to check", "1 sent today"; the note "Same lines on both ends" when
that is true for every hit shown; then the bulk action, which says exactly what it will do: "Add the 9 left",
"Add all 12", or a disabled "All in batch". With trunk links a quiet "Add with trunks" beside it. Above 20 it
asks in place: "Add 137 labels to the batch?" [Cancel] [Add 137]. A truncated search reads "Showing 500 of 592"
with "Show next 500" (the server's `offset`), and bulk adds only what is shown, as today. The first 50 rows are
rendered; "Show 50 more" slices the rest on the client (today 500 cards are drawn at once). After a bare number
the group offer stays as a full-width button above the rows: "Show whole trunk 7 with its legs (7.*)".

**Result row** (`ResultRow.vue`):

- Cable number in Barlow Semi Condensed 600. Source, in this order (`data/cableNo.ts`): `trunk_no` / `leg_no`
  of the hit; otherwise the number after the cable marker in the text, with the server's own marker rule
  (server/app/search.py:22), and only when both sides give the same number; otherwise the row leads with the
  first label line instead of a number. Under it the caption from `trunkCaption()` ("Trunk 7 · Leg 12").
- Label text: every line of the matched side, never cut with an ellipsis (it wraps). When the other side has the
  same lines in another order nothing more is shown (the header note covers it); when it differs both sides are
  shown under "Left end" and "Right end".
- Chips: "Sent today 09:15" (Should; from this device's memory until the server knows), "Unconfirmed 10:42", and
  on a wider search an orange chip with the discipline.
- "Sticker": opens `PreviewSheet` with what today's card shows (both rendered sides, material and "Template
  preview" notes, "Retry preview", source line). Loaded on demand through the existing queue of two
  (`data/labelPreview.ts`). On touch the row body is the tap target as well.
- Action cell, one state at a time:

| State | Control | Notes |
|---|---|---|
| Not in the batch | "Add" (accent tint), with a caret when the hit offers a trunk: "Add with its trunk", "Trunk only" | One request per label at a time. |
| Request running | "Adding…" disabled | Taps are dropped. Today Add has no state at all. |
| In the batch | Stepper "− 1 +" with the caption "in batch" | The middle is inert, so a double tap cannot add twice. "+" is a deliberate copy; "−" removes the newest queued row of that label. |
| Sent before | "Add again" | Queued with a "Reprint" chip; the Reason picker is highlighted when reasons exist and none is set. |
| Has an unconfirmed row | "Resolve" (warning outline) | Moves focus to the attention block. The label cannot be added until that is answered. |
| No template / no printer for this station | "Can't print" disabled | Reason in the row: "No label template for this discipline. Ask an administrator." |

- A failed add is reported in the row: "Not added: No trunk label 7 in 16K-EW-LS-Trunk." with "Add the leg only".

**One hit** (`ResultHero.vue`, `mock-kiosk-one-*.png`): the number at 60 px, caption and site, both ends as
text with "Matched" marks, each beside its rendered sticker (the preview loads at once, as today), the material
note, and "Add to batch".

**Last-batch strip** (`LastBatchStrip.vue`): one line under the results, always there after the first print on
this device: LED, "Last batch 10:42 · 6.1 to 6.12 · Sent 12 to Printer Test 150", "Print again", "Details".
It replaces the 3 s success toast.

### This batch (`BatchPane.vue`; narrow: `BatchBar.vue` + `BatchSheet.vue` with the same content)

1. Header: "This batch", "5 labels" (and "· 1 to check"), "Clear" as a text button, never beside Print.
2. Attention blocks, pinned, in this order: unconfirmed labels; the result of the last attempt; leftovers; rows
   from another site. See "Results and states".
3. Destination groups, one per printer the server will route to (`data/batchView.ts`, the rule of
   StickyCart.vue:34-46 and `stationPrinter`). Group head: tape with LED, printer name, state word, count; under
   a faulted printer the remedy and "Check again". Rows: cable number at 20 px, the first line of the left side
   in monospace (this row may truncate; a tap shows the full snapshot that will print), "x2" for copies, Remove.
   Consecutive numbers fold above six rows: "7.1 to 7.36 · 36 labels", opening on tap. A template with several
   eligible printers and no valid choice shows "Choose a printer for R200x150" with one button per printer
   (LED, name, state) in place of the "Choose printers" dialog (StickyCart.vue:147-162).
4. Footer, fixed: Operator and Reason pickers (lists from `GET /api/auth-names` and `/api/reasons`). A picker is
   hidden when its list is empty. Operator reads "Badge at print" and is not a control when a queued label's
   project has `require_rfid` (already in `GET /api/projects`). Then the Print button
   (`class="print-all-btn"`), two lines:

| Batch | First line | Second line |
|---|---|---|
| One printer | Print 12 labels | to Printer Test 150 |
| Two printers | Print 5 labels | 4 to Printer Test 150 · 1 to WS1 |
| One destination faulted | Print 2 labels | to Printer Test 150 · 1 waits for WS1 |
| Empty otherwise | Nothing to print (off) | Find a cable first |
| Only unconfirmed rows | Nothing to send (off) | Answer for the labels above first |
| Every destination faulted | replaced by the remedy, "Check again" and a quiet "Send anyway" | |
| Leftovers on the kiosk | Review 3 leftover labels | from 10:12 |

The Print button sends only the rows listed above it. There is no direct print (Owner decisions, 1).

### What each action does

- **Find / Enter in the field**: `GET /api/labels/search` with the site's ids, as today. An empty field does
  nothing. Editing the text clears results at once. A search slower than 2 s shows "Still searching…" with
  "Stop" (`useLatestResource.clear()`).
- **Enter again, text unchanged** (desk) asks `data/printPlan.ts`, which never prints:

  - `add`: the scope is one discipline; the query is a number, list or range (not a group `7.*`, not text, not a
    bundle); the response is not truncated; every expanded token has a hit; no hit has an unconfirmed row;
    `ARM_DELAY_MS` (350) since the rows were drawn; the first Enter was released; `event.repeat` is false. Enter
    then does exactly what the bulk Add button does (the hits not yet in the batch; the in-place question above
    `REVIEW_OVER`). Printing stays a separate act: the Print button or Ctrl+Enter.
  - `pick`: text, wider scope, truncated or partly found: focus moves to the first row.
  - `blocked`: nothing is added; the read-back line says why.

- **Down / Up**: move the orange marker through the rows. **Enter or Space** on a row adds it (a hint, not a
  copy, when it is already in the batch); **+** adds a copy; **Delete** removes one; **Right** opens the
  sticker; **Esc** returns to the field, **Esc** again clears it. **Up** in an empty field recalls earlier
  queries (Should).
- **Ctrl+Enter / Cmd+Enter**: Print, from anywhere. **Ctrl+K / Cmd+K**: site switcher (Print only).
- Plain Enter never answers a question: confirm dialogs start on the safe button, and the in-place questions
  take no default focus.
- **Print** (`useBatchPrint.run()`, the ported chain): entry guard → "Checking…" on the button at once →
  station re-check → cart re-read → printer choices (remembered and still eligible, else asked in the group) →
  one in-place question when the batch is unusual → policy → badge step or `cart.printAll`.
  The question replaces the footer: "Print 137 labels? 120 to Printer Test 150, 17 to WS1. First 7.1, last
  14.6." [Cancel] [Print 137]. It is asked for more than `REVIEW_OVER` (20) labels, rows from another site, a
  destination that does not read ready, or leftovers.
- **Sending**: `useBatchProgress` re-reads `GET /api/cart` once a second only while this device's print request
  is pending or a row is `printing`, never when the tab is hidden; sent rows leave the cart one by one
  (server/app/api/cart.py:372-383). The batch unlocks by itself when no row is printing. The manual "Refresh
  cart" goes.
- **Remembered** (Print, per station): site and printer choice per template in localStorage; operator and
  reason in sessionStorage (`tds-op-pick.<mode>.station.<id>`).

### Actions per job

Designed, not measured. Baseline from `ux-audit.json` (cable 7.12).

| Job | Today | New |
|---|---|---|
| One label by id, desk | 7 clicks + 5 keys cold, 2 clicks + 5 keys next | 0 clicks + 7 keys (`7.12` Enter Enter Ctrl+Enter), cold or warm |
| One label by id, kiosk | 3 taps + 5 system-keyboard keys, usually +1 to reach digits | 7 touches (`7 . 1 2`, Find, Add, Print) |
| A run `7.1-12`, desk | 2 clicks + 7 keys | 0 clicks + 9 keys (`7.1-12` Enter Enter Ctrl+Enter) |
| A run `7.1-12`, touch | 3 taps + 7 keys | 9 touches (keys, Find, Add the 12, Print) |
| Reprint a recent label | no function: the whole job again from memory | "Print again" on the strip or in Recent, then Print: 2 actions |
| Several eligible printers | +3 taps on every print | asked once per station and template |
| Badge project | +1 tap into the field, or the scan is lost | the scan lands wherever the focus is |

## Kiosk page

The same page with three differences: the site is locked, the sizes are the kiosk's, and the tablet looks after
itself. `KioskPanel` keeps the saved site (`tds-kiosk-context`, shape unchanged), the `kiosk` cart scope and its
own session id. It mounts `<PrintPanel kiosk class="kiosk-print" />` whenever a saved site exists and shows
setup **over** it, so search, results and pickers survive a visit to the chooser (today the `v-else` at
KioskPanel.vue:389 remounts the panel).

Layout at 1024 x 768 (`mock-kiosk-*.png`): bar 56; Find pane 664 with field 72, read-back, results with 101 px
rows (five on screen; today less than half a card); batch pane 360 with 50 px rows and the 84 px Print button.
Portrait or under 1000 px: one column, the batch as a bottom bar with a 64 px Print button, the keypad docked
above it.

Flow:

1. **Wake or load.** The saved site is validated against `GET /api/projects` and `/api/disciplines`. Project or
   discipline gone, or outside this station's projects: a full-pane notice "This kiosk's site is no longer
   available" with "Choose site", never a kiosk that looks ready and finds nothing. No answer from the server:
   the connection screen (see "Sign-in"), never the setup form with a raw error.
2. **Type** on the keypad, or with a hardware keyboard or scanner. Find searches; it never prints.
3. **Read** the row or the hero, and Add. Then Print.
4. **Badge** when the project needs one (below). Then "Sending 1 of 1", then the result.
5. **Take the label.** The field is empty and focused; the keypad is back.

Kiosk-only rules:

- **Setup** (`KioskSetup.vue`): list rows, not dropdowns. Step 1 project (`id="kiosk-project"`); step 2
  discipline grouped by hall (`id="kiosk-discipline"`), each row with its label count and printer with LED
  ("Printer Test 150 · Ready") or the reason it cannot print ("No template", disabled). "Start kiosk" 72 px.
  First run: full screen. Later: an `OpSheet` with Cancel over the running kiosk.
- **Change site with labels in the batch** asks first (confirmDanger): header "Labels are waiting", message
  "3 labels for 16K-EW-LS are in the batch. Print or clear them before changing site.", [Stay] [Clear 3 and
  change site]. Today the batch survives and prints the previous site's labels without a word.
- **Leave kiosk mode** asks: "Leave kiosk mode?" / "Opens the full Print page. This tablet keeps its site and
  the kiosk keeps its batch." [Stay] [Leave kiosk].
- **Sign out** asks (Print too): "Sign out of this station?" / "Printing stops on this device until someone
  signs in with the station password. The 3 labels in the batch are kept." [Stay signed in] [Sign out]. Then
  `/login?redirect=<this page>&why=signed-out`.
- **Idle reset** (`useIdleReset`, `KIOSK_IDLE_MS` = 120 000): after two minutes without touch or key the query,
  results, Operator and Reason are cleared and open sheets close. A badge step that is waiting closes; nothing
  is sent. A batch that holds labels is neither printed nor cleared: it is flagged as leftover.
- **Wake lock** while the kiosk is open (`navigator.wakeLock`, feature-detected, re-acquired on
  `visibilitychange`; it needs a secure context). Full screen from the menu.
- **One data path**: `KioskPanel` owns the site, `PrintPanel` owns one printer watch
  (`usePrinterWatch`); projects and disciplines load once and one 20 s ping loop runs instead of two.
- Should: an optional "Lock this kiosk" switch in setup. When on, Change site, Leave kiosk and Sign out ask for
  the station password (checked with `POST /api/station-auth/login`; it spends sign-in attempts, 10 a minute per
  address).

### Badge step (`BadgeStep.vue`, replaces the dialog at StickyCart.vue:279-321)

In two panes it takes the place of the batch pane and the Find pane is dimmed and inert
(`mock-kiosk-badge-*.png`); in one column it is a full-height sheet. It is not a PrimeVue Dialog and has no
close button, so nothing can steal the focus (today the Close button takes it about 0.3 s after opening and a
scan types nowhere).

- "Scan your badge" / "to print 4 labels: 3 on Printer Test 150 · 1 on WS1" / "Hold the badge to the reader.
  The labels are sent as soon as it is read."
- `<input id="rfid-scan" autofocus>` with the placeholder "Waiting for badge", masked, leading zeros kept.
- `useBadgeCapture`: while the step is open a document-level `keydown` sends printable keys to the code and
  Enter to `useRfidPrint.submit()` wherever the focus is; Escape calls `close()` (refused while busy).
- While it runs: "Checking the badge and sending…". "Cancel, nothing is sent" is the only button and is disabled
  while busy.
- Refused: a danger panel with the server's sentence ("No active employee was found for this RFID card.") and
  "Scan again, or ask your lead." The code is cleared and a fresh scan is needed; nothing retries.
  503 busy: "The badge directory is busy. Scan again in 0:05." from `Retry-After`.
  Not configured: the composable's own sentence ("RFID integration is not configured. Contact an administrator
  before printing.") and Cancel only.
- The code lives only in the composable's ref (`tests/rfid-print.test.mjs`, `tests/state.test.mjs` unchanged).

## Sign-in pages

One presentational shell, `components/operator/LoginShell.vue` (template and style only): backdrop, `BrandMark`
44 px with "TDS Printer", one glass card (440 px at most, 16 px gutters on a phone), slots for the notice, the
fields and the footer, the theme button in the corner. Each page keeps its own script. No bar above the card.

### Station sign-in (`pages/StationLogin.vue`, `mock-signin-*.png`)

- Title "Sign in this station".
- Notice, from `?why=` (`data/signIn.ts`):

| `why` | Text |
|---|---|
| `expired` | This station's session ended. Sign in again. |
| `revoked` | This station was signed out by an administrator, or its password changed. Ask an administrator. |
| `signed-out` | You signed out of this station on this device. |
| none | no notice |

  Second line, where it leads: "After sign-in: Kiosk · Nscale · 16K-EW-LS. The 3 labels in the batch are kept."
  or "After sign-in: Print."
- "Station username" (`id="station-user"`, 56 px, 18 px text, `autocomplete="username"`, autocapitalize,
  autocorrect and spellcheck off: today "Test1" for "test1" is refused). Pre-filled with the last username used
  on this device; focus then starts in the password.
- "Password" (`id="station-pass"`, `autocomplete="current-password"`) with a "Show" button.
- "Keep this device signed in" with "Up to 30 days, or until an administrator disables the station."
  Ticked by default (Must, owner decision; see "New capabilities").
- "Sign in", 60 px. Enter in the username moves to the password; Enter in the password submits; single-flight.
- Errors on an opaque danger panel under the button; fields keep their values; focus returns to the password
  with its text selected.

| Case | Text |
|---|---|
| 401 | Wrong username or password. Usernames are case-sensitive. |
| 429 | Too many attempts. Try again in 0:42. (countdown from `Retry-After`; the button is disabled until it ends) |
| 503 | the server's sentence |

- After sign-in: the redirect target (`/` or `/kiosk` only), otherwise the mode last used on this device
  (`tds-last-mode`). The typed query and the pickers come back from sessionStorage (`tds-op-return`); the batch
  comes back from the server.
- Footer: "Administrator? Admin sign-in". When an admin token exists: "Printing needs a station account.
  Stations are created in Admin, Stations."
- No stations configured (`required` is false): "This server does not use station sign-in." with "Back to Print".

### Server unreachable (`ConnectionGate.vue`)

Not a sign-in problem. `useStationAuth().restore()` keeps its tested behaviour (offline or 5xx changes neither
`required` nor `error`) and gains one additive state field, `reachable: boolean | null`.

- Cold load with a stored token and no answer: the page opens under a full-screen panel "Can't reach the print
  server" / "Trying again in 5 s." [Try now]; it retries `restore()` every 5 s and on `online` and
  `visibilitychange`, and lifts by itself. Without a stored token the same panel takes the place of the form.
- The form appears only after a real 401 or a real "required and no token".

### Admin sign-in (`pages/AdminLogin.vue`)

Same shell, title "Admin sign-in", mouse sizes (48 px fields, 52 px button). The `<script setup>` is not
touched. Its three availability texts keep their words in the notice slot: "Checking sign-in availability…",
"Could not check sign-in availability." with Retry (`LoadError`), "Server admin auth is not configured. Set
ADMIN_USERNAME, ADMIN_PASSWORD, and ADMIN_JWT_SECRET on the API host." Fields stay disabled until configured.
Footer: "Looking for the print page? It needs a station account." with a link to Print.

## Results and states (exact wording)

Print feedback lives in three places: the read-back line, the batch pane (in one column the bottom bar takes
the block's tone and the sheet opens by itself for anything except "all sent"), and the last-batch strip.
"Sent" means handed to the printer. The word "printed" is never used for a result. `{P}` is the printer's name
taken from the batch group (this also ends "Printer Printer Test 150").

### After Print is pressed

| State | Where and tone | Text | Actions and next step |
|---|---|---|---|
| Checking | Print button | "Checking…" / "station, batch and printer" | Shown at once; today nothing shows for the first three requests. |
| Sending | Footer becomes progress | "Sending 5 of 12" / "to Printer Test 150". After 15 s without a row leaving: "Still sending. The printer may be busy." | Batch, Add and Clear locked. Wait. |
| All sent | Block, ok | "Sent 12 labels" / "to Printer Test 150 at 10:42. Sent means handed to the printer: check that 12 labels came out." | [Print again] [Done]. Folds into the strip at the next search (on the kiosk also after 90 s). Field cleared and focused. |
| Not sent (safe) | Block, danger | "2 labels not sent" / "WS1: the cover is open. Close the printhead, then print again. Nothing was sent to WS1; the 2 labels are still in the batch." | [Check WS1 again]. Print reads "Print the 2 remaining" / "to WS1". The search is kept when nothing was sent. |
| Unconfirmed | Block, warning with the orange edge, pinned | "1 label may have printed" / "**7.12** was sent at 10:42, then Printer Test 150 stopped answering. Look at the printer before anything else." | [It printed] removes the record. [It did not print: queue it again] adds the label, then removes the record. Other labels can still print. |
| Partly sent | Strip plus the blocks above | "Last batch 10:42 · 7.1 to 7.12 · Sent 11 to Printer Test 150 · 1 unconfirmed" | Unconfirmed first, not sent second. |
| Lost answer | Block, warning | "Lost contact while sending" / "The server may still be sending. Checking the batch, next try in 3 s. Do not print these labels again until this clears (5 minutes at most)." | The cart is re-read every 3 s; a row that is gone was sent, a queued row with an error was not sent, a row still printing becomes unconfirmed. The print is never retried. |
| Cart cannot be read | Block, warning (the store's rule, cart.ts:96-105) | "Connection lost while sending" / "These 12 labels may have printed. Check the printer." | The read is retried; then as above. |

Causes of "not sent", mapped in `data/printOutcome.ts` from the server's known sentences; the server's own text
stays under "Details":

| Server sentence contains | Shown as |
|---|---|
| `cover is open` | {P}: the cover is open. Close the printhead, then print again. |
| `no labels loaded` | {P} has no labels loaded. Load labels, then print again. |
| `reports a fault` | {P} reports a fault (ribbon, jam or service). Check it, then print again. |
| `connect to` … `failed` | {P} is not answering. Check its power and network, then print again. |
| `Printer is busy` | {P} is busy with another job. Nothing was sent. Print again in a moment. |
| `Outcome unknown`, `Unexpected print failure`, `Printing was interrupted`, `Could not refresh print status`, `outcome could not` | Unconfirmed (the block above) |
| `not allowed on this station`, `Choose a printer for template`, `not available on this station`, `no template` | the server's sentence, then "Ask an administrator." |
| anything else | the server's sentence |

`printFailureDetail` keeps removing repeats. The frontend `PrintAllResult` type gains the `uncertain` flag the
server already sends (api/types.ts:214-219).

### Refused before sending

| Case | Text |
|---|---|
| 409 "This cart is already printing." | No error: the pane switches to Sending with "This batch is already being sent" and follows it. |
| 400 "No queued labels…" | "Nothing to send" / "Answer for the labels marked 'may have printed' first." or "The batch is empty." |
| 503 "Printing interrupted while saving progress…" | The "Lost answer" block. |
| Station gone | "Sign in to this station before printing." then the sign-in page with its reason. |
| Badge refused, busy, not configured | Inside the badge step (above). |

### Before Print is pressed

| State | Text | Next step |
|---|---|---|
| Printer faulted, every destination | "Printer Test 150: cover open" / "Close the printhead, then check again." (no labels: "…has no labels loaded" / "Load labels, then check again."; printer error: "…reports a fault" / "Check ribbon, jam or service, then check again."; offline: "…is not answering" / "Check its power and network, then check again.") | [Check again] makes one fresh ping; if the printer is fine Print returns (it does not print by itself). Quiet "Send anyway": the server stays the judge. |
| Printer faulted, one of several | Second line of Print: "to Printer Test 150 · 1 waits for WS1"; the group shows the remedy. | Print the rest, fix WS1. |
| Unknown, checking, busy, low supplies | The chip says so; nothing is held. | |
| Printer to choose | Chip "Choose printer"; in the group "Choose a printer for R200x150" with one button per printer. | Asked once; shown on the Print button. |
| No template | Panel in the Find pane: "Labels for this discipline cannot print yet" / "16K-EW-LS has no label template. Ask an administrator." Rows read "Can't print". "Open Admin" only with an admin token. | |
| No printer for this station | "No printer for this station" / "None of the printers for R150X150V1T is allowed on Plano1. Ask an administrator." | |
| Leftovers | Block, info: "3 labels were left in the batch at 10:12" [Keep] [Clear]. | Kiosk: Print reads "Review 3 leftover labels" until answered. |
| Rows from another site | Group note: "2 labels are from 16K-EW-HL"; each row carries an orange discipline chip. | Print asks once. |

### Search

| State | Text |
|---|---|
| Nothing found | "No label 7.99 in 16K-EW-LS" with [Show whole trunk 7.*] [Search all of Nscale] [Clear] |
| One character of text | "Type at least 2 characters" (no request; today it silently finds nothing) |
| Not a range | "7-3 is not a range: it will be searched as text" (before the search) |
| Partly found | "10 of 12 found · missing 7.11, 7.12" on a warning chip; Enter does not add (focus goes to the rows) |
| Too many (400) | "6,000 cables: the limit is 5,000. Narrow the range." (no "try again") |
| Truncated | "Showing 500 of 592" [Show next 500] |
| Slow | "Still searching…" [Stop] |
| Failed | `LoadError` "Search failed: <message>" [Retry]; Enter retries; the query is kept |
| Add failed | In the row: "Not added: <server sentence>" |
| Setup lists failed | `LoadError` "Could not load projects: <message>" [Retry] (replaces "Reload to retry") |

### Session and connection

| State | What the operator sees |
|---|---|
| 401 on any station request | The sign-in page with the reason and where it leads. The query and pickers return after sign-in; the batch is on the server. If a print was in flight the pane opens on "Lost answer". |
| Server unreachable on a cold load | "Can't reach the print server" / "Trying again in 5 s." [Try now]. Never the sign-in form, never kiosk setup. |
| Connection lost while working | Notice row "No connection to the print server. Retrying…"; Find and Print disabled with that reason; nothing is cleared. |
| Kiosk site gone | "This kiosk's site is no longer available" / "The discipline was removed, or this station no longer has its project." [Choose site] |

## New capabilities

**Must** (no server change):

1. Find and This batch as one page for Print and Kiosk, in the admin's language, with `OperatorBar`.
2. Readable result rows led by the cable number; the sticker on demand; a hero for one hit; 50 rows at a time.
3. In-batch state on every result with a copies stepper; single-flight Add.
4. The batch grouped by destination printer with LED and state; Print worded as the act; printer choice asked
   once and remembered.
5. Print guards ported into `useBatchPrint` with tests before any markup changes.
6. Persistent outcomes in the admin's words, plain-language causes, technical text under Details. No toasts.
7. Resolve a label that may have printed with two buttons.
8. Live progress and a batch that unlocks itself.
9. Badge step in place, with `autofocus` and key capture; "Badge at print" announced from `require_rfid`.
10. Read-back line and explained empty, odd and failed searches.
11. Site remembered on Print per station; a site is asked for before searching; wider scope explicit.
12. Printer state as a first-class element: chip with a word, `PrinterSheet`, notice row, soft hold on a fault.
13. Cable keypad on touch; the field focused with `inputmode="none"`.
14. Kiosk: saved site validated, chooser with Cancel over the running kiosk, confirms for Change site, Leave and
    Sign out, idle reset with a leftover flag, wake lock, return to the kiosk after sign-in.
15. Sign-in shell: reason and target, field hygiene, countdown on 429, "Can't reach the print server".
16. Theme and skin classes before first paint under the production CSP (`public/boot.js`).
17. The toast host fixed so its empty container cannot swallow taps.
18. Keep this device signed in (owner decision): the token is mirrored to localStorage (`tds-station-token.keep`,
    `tds-station-id.keep`) and copied back into sessionStorage before `restore()` reads it, so every existing key
    and test holds. Sign-out and the 401 handler remove both copies; a `storage` event signs out other tabs. The
    checkbox starts ticked.
19. Server changes 1, 2, 3 and 5 and their use on the page: Add with `dedupe`, bulk Add through the batch route,
    searches within the time budget, Recent and "Sent today" from the server for every tablet of the station.

**Should**, in this order while verification stays green; skip an item rather than leave it half done:

1. (Dropped by the owner: no quick print anywhere.)
2. Last-batch strip and `RecentDrawer` fed by `GET /api/cart/recent` (server change 5), with this device's memory
   (`data/recentBatches.ts`, localStorage `tds-recent.<mode>.station.<id>`) only as the fallback while the
   server answers without it. "Print again" re-adds by label id on a tap and never sends; a label that is gone
   reports "7.12 no longer exists."
3. "Sent today 09:15" chips and "Add again" from the same source.
4. (Moved to Must 18.)
5. Return state across sign-in (`tds-op-return`) and last mode (`tds-last-mode`); manifest `id` and `shortcuts`
   for Print and Kiosk.
6. In-place question for unusual batches; folded ranges in the batch.
7. "Show next 500"; "Still searching… Stop"; query recall with Up.
8. One station re-check instead of two when no step intervenes between them (needs a browser check with
   intercepted prints).
9. Kiosk lock with the station password.
10. Light-theme pairs in `tests/theme-contrast.test.mjs`; retire `--tds-chrome*`, their three test pairs and
    ThemeToggle's `chrome` look in one change.

## Server changes (all additive; 1, 2, 3 and 5 are in this release by owner decision)

| # | Change | Shape | Cost | Buys |
|---|---|---|---|---|
| 1 | Idempotent add | `POST /api/cart` body gains `dedupe: bool = false`; when true and a queued row for the label exists, return it (server/app/api/cart.py:125-152). Cart row shape is not equality-pinned. | S | Two taps that race the first response still give one label. |
| 2 | Batch add | `POST /api/cart/batch {sid, label_ids (max 500), trunk}` → `{added, skipped, items}`, one transaction. Under `/api/cart`, so the station token applies. | S | "Add all 36" is one request instead of 36; a large add cannot stop half-way. |
| 3 | Search time budget | Internal: number searches use the indexed Trunk#/Leg# columns where a discipline has them, one combined pattern, a time budget. No contract change. | M | `1-200` took 50.6 s on the dev copy, in the one process that also prints; the keypad makes ranges easier to type. Do this before or with the keypad. |
| 4 | Resolve | `POST /api/cart/{id}/resolve {outcome: "printed" \| "not_printed"}`: delete, or back to queued under the cart lock. | S | One atomic call instead of add + delete, and the decision is recorded. |
| 5 | Reprint across tablets | Nullable `label_id`, `discipline_id` on `PrintLog` (server/app/models.py:261-287; written at api/cart.py:332 and api/print.py:207; one Alembic migration, indexes on `label_id` and `(station_id, ts)`); `GET /api/cart/recent?limit=30` with the station's own rows. | M | Recent and "Sent today" on every tablet of the station and across shifts. |
| 6 | Cable number and destination from the server | `cable_no` on search hits and cart rows; `printer_id`, `printer_name`, `needs_choice`, `discipline_id` on cart rows. | S | The page stops copying the marker and routing rules. |

In this release: 1, 2, 3 and 5. Not in this release: 4 (the page resolves with add + delete, as described under
"Unconfirmed") and 6 (the page keeps `data/cableNo.ts` and the routing rule in `data/batchView.ts`). Change 5 is
the only migration: write it with a downgrade, test it like `server/tests/test_station_projects.py`
(`test_migration_keeps_stations_unlimited`), and back up the database before applying it anywhere.

Do not add fields to the equality-pinned shapes: the station object, `{required}`, print-policy, and the
`printers[]` items of the print result.

## Logic modules (pure or DOM-free, each with a flat `tests/<name>.test.mjs`)

| Module | Contract |
|---|---|
| `data/queryReadback.ts` | `readQuery(text) → { kind: 'empty' \| 'leg' \| 'trunk' \| 'group' \| 'list' \| 'range' \| 'text' \| 'short' \| 'tooMany' \| 'notRange', count?, first?, last?, sentence }`, mirroring server/app/search.py:71-125; `foundSentence(response, scopeName)`; `missing(response)`. |
| `data/cableNo.ts` | `cableNo(hit \| cartItem) → { text, source: 'columns' \| 'marker' \| 'none' }`; `markCable(line, no)` for the highlight. Marker rule as server/app/search.py:22; both sides must agree. |
| `data/printPlan.ts` | `REVIEW_OVER = 20`, `ARM_DELAY_MS = 350`; `planFor(input) → { kind: 'add' \| 'pick' \| 'blocked', labelIds, reason? }` (never a print); `printButton(batchView) → { title, sub, disabled }`; `needsReview(batchView, site)`. A test for every refusal, and one proving no input yields a print. |
| `data/batchView.ts` | `batchView(items, station, printers, pings, choices) → { groups: [{ printer, tone, stateWord, remedy, needsChoice, rows: [{ ids, labelId, cable, text, copies, status }], folded }], uncertain, queued, countByLabel, otherSite }`. Holds the routing rule of StickyCart.vue:34-46. |
| `data/printOutcome.ts` | `outcomeOf(before, result, after) → { sent, byPrinter, notSent: [{ printer, cause, sentence, details, items }], uncertain }`; `causeOf(sentence)`; `outcomeFromCart(before, after)` for a lost answer. |
| `data/recentBatches.ts` | Ring of 30 per station and mode; `record(before, outcome)`, `list()`, `sentToday(labelId)`. Stores label ids, cable numbers, first lines, printer names, counts and time. Never the badge code. |
| `data/operatorContext.ts` | Read, validate and write `tds-print-context.station.<id>`, printer choices `tds-printer-choice.station.<id>` `{templateId: printerId}`, pickers in sessionStorage. |
| `data/signIn.ts` | `reasonText(why)`, `targetLine(redirect, site, batchCount)`, `countdown(seconds)`. |
| `data/kioskSite.ts` | `checkSite(saved, projects, disciplines) → 'ok' \| 'gone' \| 'unknown'`. |
| `composables/useBatchPrint.ts` | The ported guards. `{ run(), phase: 'idle' \| 'checking' \| 'choosing' \| 'asking' \| 'badge' \| 'sending', canPrint, choices, choose(templateId, printerId), confirm(), cancel(), rfid }`. Injected dependencies (cart, stationAuth, clock) so node can test it. |
| `composables/useBatchAdd.ts` | Per-label in-flight lock; `add(id, trunk)`, `addMany(ids, trunk)`, `stepDown(labelId)`, `adding(labelId)`. Calls the store's `add` / `addMany` / `remove` only. |
| `composables/useBatchProgress.ts` | 1 s reads while this device sends or a row is printing, 3 s while recovering, none when hidden. One poller. |
| `composables/useBadgeCapture.ts` | Document-level key capture while the badge step is open. |
| `composables/usePrintSession.ts` | One object per `PrintPanel`, provided to the Find and batch components: query, results, plan, batch view, print run, outcome, recent, leftover flag. The only interface between the two panes. |
| `composables/usePrinterWatch.ts` | One ping loop (`PILL_REFRESH_MS`, `startVisibleInterval`) for the site's printer and one ping per distinct batch destination; `checkNow(id)`. |
| `composables/useIdleReset.ts`, `useWakeLock.ts` | Kiosk only. |

## File ownership (parallel build, disjoint units)

Shared files have one owner; everyone else reports a needed change instead of editing. Start after the admin
integration has landed: it is still changing `App.vue`, `style.css` and `ThemeToggle.vue`.

| Unit | Owns | Depends on |
|---|---|---|
| **A. Shell and skin** | `frontend/index.html`, `frontend/public/boot.js` (new), `frontend/public/manifest.json`, `src/style.css` (one operator block appended at the end; the stale-selector list), `src/App.vue`, `src/api/types.ts`, `src/components/ThemeToggle.vue`, `src/components/operator/OperatorBar.vue`, `StationMenu.vue`, `SiteSwitcher.vue`, `PrinterSheet.vue`, `OpSheet.vue` (the one sheet: side panel on wide screens, bottom sheet on narrow, opaque on touch), `src/data/operatorContext.ts`, `src/data/printerPill.ts` (additive `stateWord`), `src/composables/usePrinterWatch.ts`, `tests/theme-contrast.test.mjs`, `tests/operator-context.test.mjs`, additions to `tests/printer-pill.test.mjs` | nothing |
| **B. Print logic** | `src/data/queryReadback.ts`, `cableNo.ts`, `printPlan.ts`, `batchView.ts`, `printOutcome.ts`, `recentBatches.ts`; `src/composables/useBatchPrint.ts`, `useBatchAdd.ts`, `useBatchProgress.ts`, `useBadgeCapture.ts`, `usePrintSession.ts`; their tests. No `.vue` file, no store change. | nothing (types from A are stated in this spec) |
| **C. Find pane** | `src/pages/PrintPanel.vue`, `src/components/print/SearchBar.vue`, `CableKeypad.vue`, `ReadbackLine.vue`, `StartPanel.vue`, `ResultList.vue`, `ResultRow.vue`, `ResultHero.vue`, `PreviewSheet.vue`, `LastBatchStrip.vue`, `StickerPreview.vue`; removes `ResultCard.vue`, `components/PingPill.vue` | A (bar, sheet), B |
| **D. Batch pane** | `src/components/print/BatchPane.vue`, `BatchGroup.vue`, `BatchRow.vue`, `BatchAttention.vue`, `PrinterChoice.vue`, `PrintButton.vue`, `BadgeStep.vue`, `BatchBar.vue`, `BatchSheet.vue`, `RecentDrawer.vue`, `QuickPickChip.vue`; removes `StickyCart.vue`, `CartPanel.vue` | A (sheet), B |
| **E. Kiosk** | `src/pages/KioskPanel.vue`, `src/components/kiosk/KioskSetup.vue`, `KioskNotice.vue`, `src/stores/kiosk.ts` (additive only), `src/data/kioskSite.ts`, `src/composables/useIdleReset.ts`, `useWakeLock.ts`, their tests | A, C (mounts `PrintPanel`) |
| **F. Session and sign-in** | `src/stores/stationAuth.ts` (additive `reachable`, the kept copy), `src/router/index.ts`, `src/api/client.ts` (`why` on the station redirect, `Retry-After` kept in `ApiError`; the admin redirect literal unchanged), `src/pages/StationLogin.vue`, `src/pages/AdminLogin.vue` (template and style only), `src/components/operator/LoginShell.vue`, `ConnectionGate.vue`, `src/data/signIn.ts`, `tests/sign-in.test.mjs`, additions to `tests/station-auth.test.mjs` and `tests/api-client-auth.test.mjs` | A (classes on `<html>`) |
| **G. Server (changes 1, 2, 3, 5)** | `server/app/api/cart.py`, `server/app/api/print.py`, `server/app/api/labels.py`, `server/app/search.py`, `server/app/models.py`, one Alembic revision, new files under `server/tests/` | nothing; C and D use the new routes |

Not touched by anyone: `src/stores/cart.ts`, `src/stores/session.ts`, `src/composables/useRfidPrint.ts`,
`src/composables/latestResource.ts`, `src/data/trunks.ts`, `src/data/printResult.ts`, `src/data/labelPreview.ts`,
`src/main.ts`, everything under `src/components/admin/` and `src/pages/Admin.vue`.

Order: A, B and F start together. C and D start against the contracts above and integrate when B lands. E last.
One integration pass removes the old components and the App.vue header.

## Verification

- `cd frontend && npm test` (556 tests today, all must pass, the pinned ones unchanged) and `npx vue-tsc --noEmit`;
  `npm run build` at integration points, then replay `dist` with the production CSP header to confirm
  `boot.js` runs.
- `cd server && ../.venv/bin/python -m pytest -q` when unit G is built.
- Browser checks against `http://localhost:5173` with a `zz-` station, in both themes at 1440 x 900, 1024 x 768
  (touch) and 390 x 844, every print intercepted (see the never-print rule; helpers and rules in
  `…/scratchpad/pw/README.md`):
  1. One label by id on a desk with the keyboard only; assert one `POST /api/cart` and one `POST /api/cart/print`
     with the body `{sid, operator, reason}`.
  2. A triple click on Print and a held Ctrl+Enter: exactly one print request. Enter, held or repeated, in the
     field or on a row: no print request, ever.
  3. A double tap on Add: one `POST /api/cart`.
  4. Mocked results: all sent, not sent (cover open), unconfirmed, partly sent, 409, 400, 503, a dropped
     connection, a row stuck in `printing`. Each state matches the wording above and nothing is resent.
  5. Badge project: a scan typed with the focus anywhere prints once; Enter cannot close the step; a refused
     badge needs a fresh scan.
  6. Several eligible printers: asked once, sent as `printer_choices`, asked again when the choice stops being
     eligible.
  7. Kiosk: no element swallows taps over the search field; the system keyboard stays closed; idle reset keeps
     the batch; Change site, Leave and Sign out ask; sign-in returns to `/kiosk`.
  8. Session: a mocked 401 lands on the sign-in page with its reason; an aborted `/api/station-auth/status` on a
     cold load shows the connection screen and recovers.
  9. No horizontal overflow, no console errors, focus visible on every control, targets at the sizes of the table.
- Screenshots of the result in the mockup's views, compared with the PNGs listed at the top and with the
  "before" shots.

## What this spec rests on

Read in full: the six maps (behaviours cut at 450 to 900 characters where long; contracts and risks in full),
the admin spec and `admin.html`, the three proposals. Read in source: `components/print/StickyCart.vue:28-143`,
`App.vue:1-123`, `api/client.ts:96-128`, `router/index.ts:33-60`, `pages/StationLogin.vue:13-39`,
`components/BrandMark.vue:1-30`, `server/app/search.py:14-46`, `api/types.ts:214-219`, the token blocks and the
skin variables of `style.css`. Other line references come from the maps. Looked at: three admin result
screenshots, two "before" operator screenshots, three of the confidence designer's drafts, and every PNG listed
at the top.

Not done: no application code was written and no test was run for this spec; the mockup is static HTML with
sample data; nothing was tried on a tablet, a wall panel, a badge reader or a printer (`inputmode="none"`, the
wake lock and full screen differ between iPad Safari and Android panels); action counts for the new design are
counted from the design; the thresholds (12, 20, 350 ms, 600 ms, two minutes) are starting values.
