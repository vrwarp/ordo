import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Every port the end-to-end suite listens on, in one table (design/23 "Ports"): each row is a spec's ports as
 * an offset from one base and a count, the ports that spec really opens (hubs, proxies, servers). A spec
 * reads its ports with `portOf(row, i)`, never a literal and never an environment variable of its own, so
 * two specs cannot share a port and `e2e/ports.test.ts` checks the table: offsets unique, ranges disjoint,
 * every range inside the span, and no spec with a literal port or a port variable.
 *
 * The base is `ORDO_E2E_PORT_BASE` when set. On CI (`CI` or `ORDO_CI`) it is fixed at 16000. Otherwise it is
 * 16000 + 1000 x (a hash of this checkout's path, mod 15): two worktrees of the repository on one machine get
 * different bases, so their suites can run side by side. Every default range ends below 32768, where Linux
 * starts handing out ephemeral ports (`ip_local_port_range`), and starts at 16000 or above. An explicit base may
 * sit below 16000 (a wave's parallel tracks each take a block outside the default bases, design/29 §4); it then
 * keeps out of 5000-5999 (`tools/serve-demo.mjs` serves on 5173) and 8000-8999 (the shared `ORDO_E2E_PORT`s), and
 * no row may land on a port browsers refuse to fetch (10080 is one: base 10000 puts `local-golive` there).
 *
 * The shared web server of `playwright.config.ts` (the hub most specs use, `helpers.ts` PORT) is the row
 * `shared`; `ORDO_E2E_PORT` still moves it on its own.
 */

/** Ports from the base the table may use: every row ends below base + span. */
export const PORT_SPAN = 1000;
/** The lowest default base and the number of 1000-port slots a checkout's hash picks from. */
export const DEFAULT_BASE_MIN = 16_000;
export const DEFAULT_BASE_SLOTS = 15;
/** The base CI uses (one checkout per runner). */
export const CI_PORT_BASE = 16_000;

type Row = {
  /** First port, from the base. */
  readonly offset: number;
  /** How many ports from there (index 0 .. count - 1). */
  readonly count: number;
  /** The spec that owns the row (path under e2e/); a spec not written yet holds the row reserved. */
  readonly spec: string;
  /** What each port is for. */
  readonly what: string;
};

export const PORT_TABLE = {
  shared: {
    offset: 0,
    count: 1,
    spec: '(playwright.config.ts)',
    what: 'the shared web server; ORDO_E2E_PORT overrides',
  },
  degraded: { offset: 10, count: 1, spec: 'degraded.spec.ts', what: 'hub' },
  operator: { offset: 11, count: 1, spec: 'operator.spec.ts', what: 'hub' },
  'plan-continuous-scroll': {
    offset: 12,
    count: 1,
    spec: 'plan-continuous-scroll.spec.ts',
    what: 'hub',
  },
  'surfaces-upgrade': {
    offset: 13,
    count: 1,
    spec: 'surfaces-upgrade.spec.ts',
    what: 'hub (restarted on a seeded surfaces row)',
  },
  'loop-navigation': { offset: 14, count: 1, spec: 'loop-navigation.spec.ts', what: 'hub' },
  'stage-timer': { offset: 25, count: 1, spec: 'stage-timer.spec.ts', what: 'hub' },
  'live-keys': { offset: 15, count: 1, spec: 'live-keys.spec.ts', what: 'hub' },
  'reload-live': { offset: 16, count: 3, spec: 'reload-live.spec.ts', what: 'one hub per test' },
  'link-silent-hub': { offset: 20, count: 2, spec: 'link-silent-hub.spec.ts', what: '0 TCP proxy, 1 hub' },
  'link-blip': { offset: 22, count: 2, spec: 'link-blip.spec.ts', what: '0 TCP proxy, 1 hub' },
  'link-fallback-leave': { offset: 24, count: 1, spec: 'link-fallback-leave.spec.ts', what: 'hub' },
  'pptx-import-choice': {
    offset: 30,
    count: 2,
    spec: 'pptx-import-choice.spec.ts',
    what: '0 hub, 1 hub without LibreOffice and ORDO_PRERENDER=on (moving auto; then, in a later test, ORDO_PRERENDER_MOVING=off)',
  },
  'pptx-native': {
    offset: 32,
    count: 2,
    spec: 'pptx-native.spec.ts',
    what: '0 hub, 1 hub without LibreOffice and ORDO_PRERENDER=on (moving auto; then, in a later test, ORDO_PRERENDER_MOVING=off)',
  },
  'pptx-media': { offset: 34, count: 1, spec: 'pptx-media.spec.ts', what: 'hub' },
  'pptx-import-tab': { offset: 35, count: 1, spec: 'pptx-import-tab.spec.ts', what: 'hub' },
  'pptx-lineart': {
    offset: 36,
    count: 1,
    spec: 'pptx-lineart.spec.ts',
    what: 'hub without LibreOffice and ORDO_PRERENDER=on',
  },
  'pptx-decor': {
    offset: 37,
    count: 2,
    spec: 'pptx-decor.spec.ts',
    what: '0 hub without LibreOffice and ORDO_PRERENDER=off (Import tab), 1 hub with LibreOffice (upload route)',
  },
  'pptx-guard': {
    offset: 39,
    count: 2,
    spec: 'pptx-guard.spec.ts',
    what: '0 hub with LibreOffice, 1 hub without LibreOffice and ORDO_PRERENDER=off',
  },
  'pptx-text': {
    offset: 41,
    count: 1,
    spec: 'pptx-text.spec.ts',
    what: 'hub without LibreOffice and ORDO_PRERENDER=on',
  },
  'chaos-output': {
    offset: 50,
    count: 10,
    spec: 'chaos-output.spec.ts',
    what: '0 hub, 1 hub, 2 hub, 3 file-outage proxy of 2 and 9, 4 hub, 5 file-outage proxy of 4, 6 hub (quota), 7 hub (GPU loss), 8 hub (stand-in 3b), 9 hub (no storage)',
  },
  'chaos-operator': { offset: 60, count: 9, spec: 'chaos-operator.spec.ts', what: 'one hub per test' },
  'chaos-stage': { offset: 70, count: 2, spec: 'chaos-stage.spec.ts', what: '0 hub, 1 hub (fallback bus)' },
  'chaos-hub': {
    offset: 75,
    count: 2,
    spec: 'chaos-hub.spec.ts',
    what: '0 hub (supervisor and children), 1 hub with a short library stall watchdog',
  },
  'local-golive': { offset: 80, count: 2, spec: 'local-golive.spec.ts', what: 'one hub per test' },
  show: { offset: 82, count: 1, spec: 'show.spec.ts', what: 'hub' },
  decks: { offset: 83, count: 1, spec: 'decks.spec.ts', what: 'hub' },
  'decks-files': { offset: 88, count: 1, spec: 'decks-files.spec.ts', what: 'hub' },
  'decks-drive': { offset: 117, count: 1, spec: 'decks-drive.spec.ts', what: 'hub' },
  'decks-verses': { offset: 90, count: 1, spec: 'decks-verses.spec.ts', what: 'hub' },
  'decks-editing': { offset: 84, count: 1, spec: 'decks-editing.spec.ts', what: 'hub' },
  'decks-saving': {
    offset: 94,
    count: 2,
    spec: 'decks-saving.spec.ts',
    what: '0 hub that is stopped and started, 1 hub that is stopped over a reload',
  },
  'decks-sound': { offset: 123, count: 1, spec: 'decks-sound.spec.ts', what: 'hub' },
  accounts: {
    offset: 718,
    count: 2,
    spec: 'accounts.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google',
  },
  'accounts-computers': {
    offset: 91,
    count: 3,
    spec: 'accounts-computers.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google, 2 the same hub for the test that stops it',
  },
  'accounts-lock': {
    offset: 96,
    count: 2,
    spec: 'accounts-lock.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google',
  },
  'accounts-lists': {
    offset: 98,
    count: 2,
    spec: 'accounts-lists.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google',
  },
  'accounts-teams': {
    offset: 721,
    count: 2,
    spec: 'accounts-teams.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google',
  },
  'accounts-sharing': {
    offset: 723,
    count: 2,
    spec: 'accounts-sharing.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google',
  },
  'team-decks': {
    offset: 745,
    count: 2,
    spec: 'team-decks.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google',
  },
  'decks-templates': {
    offset: 605,
    count: 3,
    spec: 'decks-templates.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google, 2 the hub of another church',
  },
  'decks-starting': { offset: 1, count: 1, spec: 'decks-starting.spec.ts', what: 'hub' },
  thumbnails: { offset: 608, count: 1, spec: 'thumbnails.spec.ts', what: 'hub' },
  'decks-songs': { offset: 717, count: 1, spec: 'decks-songs.spec.ts', what: 'hub' },
  'pages-demo': {
    offset: 85,
    count: 1,
    spec: 'pages-demo.spec.ts',
    what: 'static server of the Pages build',
  },
  'pro7-import': { offset: 86, count: 1, spec: 'pro7-import.spec.ts', what: 'hub' },
  'pages-demo-vm': {
    offset: 87,
    count: 1,
    spec: 'pages-demo-vm.spec.ts',
    what: 'static server of the Pages build (with range requests)',
  },
  'pages-demo-ipad-test': {
    offset: 89,
    count: 1,
    spec: 'pages-demo-ipad-test.spec.ts',
    what: 'static server of the iPad test page',
  },
  'editor-m4': { offset: 100, count: 1, spec: 'editor-m4.spec.ts', what: 'hub' },
  'editor-text': { offset: 101, count: 1, spec: 'editor-text.spec.ts', what: 'hub' },
  'editor-group': { offset: 102, count: 1, spec: 'editor-group.spec.ts', what: 'hub' },
  'editor-format': { offset: 103, count: 1, spec: 'editor-format.spec.ts', what: 'hub' },
  'editor-pictures': { offset: 104, count: 1, spec: 'editor-pictures.spec.ts', what: 'hub' },
  'editor-slides': { offset: 105, count: 1, spec: 'editor-slides.spec.ts', what: 'hub' },
  'editor-reimport': { offset: 106, count: 1, spec: 'editor-reimport.spec.ts', what: 'hub' },
  'editor-stage': { offset: 107, count: 1, spec: 'editor-stage.spec.ts', what: 'hub' },
  'editor-merge': { offset: 108, count: 1, spec: 'editor-merge.spec.ts', what: 'hub' },
  'editor-keys': { offset: 109, count: 1, spec: 'editor-keys.spec.ts', what: 'hub' },
  'editor-script': { offset: 110, count: 1, spec: 'editor-script.spec.ts', what: 'hub' },
  'editor-canvas-first': { offset: 111, count: 1, spec: 'editor-canvas-first.spec.ts', what: 'hub' },
  'editor-fit': { offset: 112, count: 1, spec: 'editor-fit.spec.ts', what: 'hub' },
  'editor-back': { offset: 967, count: 1, spec: 'editor-back.spec.ts', what: 'hub' },
  'editor-unsaved': { offset: 113, count: 1, spec: 'editor-unsaved.spec.ts', what: 'hub' },
  'editor-insert': { offset: 114, count: 1, spec: 'editor-insert.spec.ts', what: 'hub' },
  'editor-shapes': { offset: 115, count: 1, spec: 'editor-shapes.spec.ts', what: 'hub' },
  'editor-effects': { offset: 116, count: 1, spec: 'editor-effects.spec.ts', what: 'hub' },
  'editor-wordart': { offset: 118, count: 1, spec: 'editor-wordart.spec.ts', what: 'hub' },
  'editor-chart': { offset: 119, count: 1, spec: 'editor-chart.spec.ts', what: 'hub' },
  'pptx-chart': { offset: 120, count: 1, spec: 'pptx-chart.spec.ts', what: 'hub without LibreOffice' },
  'editor-iw': { offset: 121, count: 1, spec: 'editor-iw.spec.ts', what: 'hub' },
  'editor-effects-deep': { offset: 125, count: 1, spec: 'editor-effects-deep.spec.ts', what: 'hub' },
  'editor-options': { offset: 127, count: 1, spec: 'editor-options.spec.ts', what: 'hub' },
  'editor-css-parity': { offset: 131, count: 1, spec: 'editor-css-parity.spec.ts', what: 'hub' },
  'editor-lock': { offset: 132, count: 1, spec: 'editor-lock.spec.ts', what: 'hub' },
  // The iPad specs run three times (landscape, portrait and the Android tablet projects), one test at a time: a
  // test that runs in each takes one port per project where they would otherwise reuse each other's hub data.
  'ipad-edit': { offset: 200, count: 4, spec: 'ipad/edit.spec.ts', what: 'one hub per test' },
  'ipad-group': {
    offset: 210,
    count: 3,
    spec: 'ipad/group.spec.ts',
    what: '0 landscape, 1 portrait, 2 chromium-tablet (skips)',
  },
  'ipad-touch-targets': {
    offset: 215,
    count: 3,
    spec: 'ipad/touch-targets.spec.ts',
    what: '0 landscape, 1 portrait, 2 chromium-tablet',
  },
  'ipad-touch': {
    offset: 220,
    count: 6,
    spec: 'ipad/touch.spec.ts',
    what: 'tests 0-2 landscape, 3-5 portrait',
  },
  'ipad-insert': {
    offset: 226,
    count: 3,
    spec: 'ipad/insert.spec.ts',
    what: '0 landscape, 1 portrait, 2 chromium-tablet',
  },
  'ipad-shapes': {
    offset: 229,
    count: 3,
    spec: 'ipad/shapes.spec.ts',
    what: '0 landscape, 1 portrait, 2 chromium-tablet',
  },
  'ipad-effects': {
    offset: 232,
    count: 3,
    spec: 'ipad/effects.spec.ts',
    what: '0 landscape, 1 portrait, 2 chromium-tablet',
  },
  'ipad-wordart': {
    offset: 235,
    count: 3,
    spec: 'ipad/wordart.spec.ts',
    what: '0 landscape, 1 portrait, 2 chromium-tablet',
  },
  'ipad-chart': {
    offset: 238,
    count: 3,
    spec: 'ipad/chart.spec.ts',
    what: '0 landscape, 1 portrait, 2 chromium-tablet',
  },
  'ipad-toolbar': {
    offset: 244,
    count: 3,
    spec: 'ipad/toolbar.spec.ts',
    what: '0 webkit-ipad, 1 webkit-ipad-portrait, 2 chromium-tablet',
  },
  'ipad-tools-timing': {
    offset: 241,
    count: 3,
    spec: 'ipad/tools-timing.spec.ts',
    what: '0 landscape, 1 portrait, 2 chromium-tablet',
  },
  // Phones P0 (design/28 §8), the code split: a spec both phone projects run takes one port per project.
  // 310-339 belong to the compact shell's specs, 340-349 to the hub's, 350-359 to the integration's.
  'split-full': { offset: 300, count: 1, spec: 'split-full.spec.ts', what: 'hub' },
  'ipad-split': {
    offset: 301,
    count: 3,
    spec: 'ipad/split.spec.ts',
    what: '0 webkit-ipad, 1 webkit-ipad-portrait, 2 chromium-tablet',
  },
  'phone-split': {
    offset: 305,
    count: 2,
    spec: 'phone/split.spec.ts',
    what: '0 webkit-iphone, 1 chromium-android',
  },
  // The compact shell: one hub per test and project (test k: 2k webkit-iphone, 2k+1 chromium-android), so a
  // test's sign-ins, lockouts and live service never meet another's; the row may grow to 26.
  'phone-shell': {
    offset: 310,
    count: 24,
    spec: 'phone/shell.spec.ts',
    what: 'test k: 2k webkit-iphone, 2k+1 chromium-android',
  },
  'phone-demo': {
    offset: 336,
    count: 2,
    spec: 'phone/demo.spec.ts',
    what: 'static server of the Pages build, one per phone project',
  },
  // Phones P0, the hub lane (design/28 §8 "Live boundary" and "Hub"): offsets 340-349.
  'phone-live-boundary': {
    offset: 340,
    count: 2,
    spec: 'phone/live-boundary.spec.ts',
    what: '0 webkit-iphone, 1 chromium-android',
  },
  'phones-live-load': { offset: 345, count: 1, spec: 'phones-live-load.spec.ts', what: 'hub' },
  'phones-writes': { offset: 346, count: 1, spec: 'phones-writes.spec.ts', what: 'hub' },
  // M9 wave r2b's specs: offsets 400-659, in offset order (sub-wave 1: 400-459; sub-wave 1b: 440, and 445-449 kept
  // for its integration; the integrations' 425, 630-659).
  // effect-units: effects past the budget and lone line art drawn from units.
  'effect-units': {
    offset: 400,
    count: 2,
    spec: 'effect-units.spec.ts',
    what: '0 hub (effects past the budget), 1 hub without LibreOffice and ORDO_PRERENDER=on (hostile lone line art, upload route)',
  },
  // units-live: a GO never waits for drawing; late parts fade in; the plan warmed ahead.
  'units-live': {
    offset: 405,
    count: 2,
    spec: 'units-live.spec.ts',
    what: '0 hub without LibreOffice and ORDO_PRERENDER=on (a jump to a slide not prepared; a GO 50 ms after its arm), 1 the same kind of hub (the plan warmed ahead)',
  },
  // leaf-editor (sub-wave 2): the editor draws line art, shadows and glows whole, in idle time, never while live.
  'editor-whole': {
    offset: 410,
    count: 1,
    spec: 'editor-whole.spec.ts',
    what: 'hub without LibreOffice and ORDO_PRERENDER=on (a line art deck, two effects slides, a live service)',
  },
  'ipad-editor-whole': {
    offset: 412,
    count: 3,
    spec: 'ipad/editor-whole.spec.ts',
    what: '0 webkit-ipad, 1 webkit-ipad-portrait, 2 chromium-tablet',
  },
  'editor-table': { offset: 420, count: 1, spec: 'editor-table.spec.ts', what: 'hub' },
  'ipad-table-targets': {
    offset: 421,
    count: 3,
    spec: 'ipad/table-targets.spec.ts',
    what: '0 webkit-ipad, 1 webkit-ipad-portrait, 2 chromium-tablet',
  },
  // The integration of sub-wave 1: a PowerPoint table imported, a cell edited, live.
  'pptx-table-edit': {
    offset: 425,
    count: 1,
    spec: 'pptx-table-edit.spec.ts',
    what: 'hub without LibreOffice and ORDO_PRERENDER=on (import tableDeck, edit a cell, Go live)',
  },
  // tables-conv: PowerPoint tables imported as one table object.
  'pptx-tables': {
    offset: 430,
    count: 3,
    spec: 'pptx-tables.spec.ts',
    what: '0 hub without LibreOffice and ORDO_PRERENDER=on (Import tab), 1 hub without LibreOffice and ORDO_PRERENDER=on (upload route), 2 hub with LibreOffice',
  },
  // tables-cells (1b): 'Make editable' on LibreOffice's page a native import stored, on a hub with LibreOffice.
  'editor-reimport-lo': {
    offset: 440,
    count: 1,
    spec: 'editor-reimport-lo.spec.ts',
    what: 'hub with LibreOffice (a 64 KB page made editable: 202, the job, its text boxes)',
  },
  // golive-prepare (design/29 §2.3 M8): Go live prepared beside the running service.
  'golive-prepare': {
    offset: 450,
    count: 3,
    spec: 'golive-prepare.spec.ts',
    what: '0 hub with a slowed library (Go live again during a service), 1 hub (size ceiling), 2 hub with a slowed library (Go live from Plans)',
  },
  // live-frame (sub-wave 2): crowded slides, pictures past a screen's prepared count and effects past one frame of
  // units drawn whole, from the underlay frame under the live raster.
  'live-frame': {
    offset: 470,
    count: 1,
    spec: 'live-frame.spec.ts',
    what: 'hub without LibreOffice and ORDO_PRERENDER=on (a crowded slide, the late frame, the switches, effects past one frame, an ordinary slide)',
  },
  'many-pictures': {
    offset: 472,
    count: 1,
    spec: 'many-pictures.spec.ts',
    what: 'hub without LibreOffice and ORDO_PRERENDER=on (a slide past 16 images: made in Decks, shown without and with its picture)',
  },
  // live-by-ref (design/29 §2.3 M2): a hub killed and restarted during a 6 MiB service kept by reference.
  'live-by-ref': {
    offset: 480,
    count: 1,
    spec: 'live-by-ref.spec.ts',
    what: 'hub (restarted)',
  },
  // xml-compact (design/29 B3-B6): dense decks through the upload route and the Import tab.
  'pptx-dense': {
    offset: 510,
    count: 2,
    spec: 'pptx-dense.spec.ts',
    what: '0 hub without LibreOffice and ORDO_PRERENDER=off (the upload route: a traced deck, an 80 MB deck, a part and a slide past the bounds, a deck declaring 1.25 GiB), 1 hub without LibreOffice and ORDO_PRERENDER=off (the Import tab: the browser parses a 12 MB deck, declines an 80 MB one and the hub parses it)',
  },
  // sub-wave 2's integration (chore (c)): the seams between the tracks that no single track's spec can see.
  'sw2-seams': {
    offset: 630,
    count: 2,
    spec: 'sw2-seams.spec.ts',
    what: '0 hub without LibreOffice and ORDO_PRERENDER=on (a restarted hub with a crowded service: the screen holding the copy is sent its state by name and still draws the top square), 1 hub without LibreOffice with ORDO_PRERENDER=on and ORDO_MIN_FREE_GB=10000 (the free-space floor: uploads and imports paused, the service keeps running)',
  },
  // import-whole (Q24.b, sub-wave 3): heavy slides come in whole through the upload route; the off hub reuses port 0 after the first hub ends.
  'pptx-prerender-import': {
    offset: 540,
    count: 2,
    spec: 'pptx-prerender-import.spec.ts',
    what: '0 hub with LibreOffice and ORDO_PRERENDER=on (then, in a later test, ORDO_PRERENDER=off), 1 hub without LibreOffice and ORDO_PRERENDER=on (moving auto; then, in a later test, ORDO_PRERENDER_MOVING=off)',
  },
  // bake-worker (Q24.b, sub-wave 3): the operator page makes, keeps and holds the pictures of heavy slides.
  bake: {
    offset: 520,
    count: 1,
    spec: 'bake.spec.ts',
    what: 'hub (seeded heavy slides), ORDO_PRERENDER=on; restarted with ORDO_PRERENDER=off in the last test',
  },
  // shape-raster (Q53, sub-wave 3): many-point shapes drawn into one picture by the hub's own Chromium; the second hub has none.
  'pptx-raster': {
    offset: 550,
    count: 2,
    spec: 'pptx-raster.spec.ts',
    what: '0 hub without LibreOffice with Chromium and ORDO_PRERENDER=on (the picture of shapes, the screen, Reset slide, Re-import), 1 hub without LibreOffice and without Chromium (the same deck as today, and says so)',
  },
  // B1 "Pictures on" (design/29 section 1.13, ADR 0017): the picture arms on a hub without LibreOffice (PR CI) and
  // with it (its own file, the LO-hub H and I @nightly, Q124.a), and one spare block for a B1 spec not yet named.
  prerender: {
    offset: 600,
    count: 4,
    spec: 'prerender.spec.ts',
    what: '0 hub without LibreOffice and ORDO_PRERENDER=on, 1 the same hub restarted or a second hub (take-over, hub restart), 2 TCP proxy, 3 spare',
  },
  'prerender-lo': {
    offset: 610,
    count: 4,
    spec: 'prerender-lo.spec.ts',
    what: '0 hub with LibreOffice and ORDO_PRERENDER=on, 1 the same hub restarted or a second hub, 2 TCP proxy, 3 spare',
  },
  'prerender-spare': {
    offset: 620,
    count: 4,
    spec: 'prerender-spare.spec.ts',
    what: 'reserved for a B1 spec not yet named (rename the row and its spec together)',
  },
  // B2-B5 (the 0.14.0 release), reserved by its scaffolding so the parallel tracks never add rows: B2's moving slides
  // (ORDO_PRERENDER_MOVING on, then off) and B4's song tools. Each track writes the spec its row names.
  'prerender-moving': {
    offset: 640,
    count: 2,
    spec: 'prerender-moving.spec.ts',
    what: '0 hub without LibreOffice, ORDO_PRERENDER=on and ORDO_PRERENDER_MOVING=on (restarted with ORDO_PRERENDER_MOVING=off in the last test), 1 spare',
  },
  'song-tools': {
    offset: 650,
    count: 1,
    spec: 'song-tools.spec.ts',
    what: 'hub without LibreOffice (Split reveal, Convert to song, the bilingual band)',
  },
  'song-charts': { offset: 26, count: 1, spec: 'song-charts.spec.ts', what: 'hub' },
  // The Electron shell (apps/shell), project electron-shell.
  'electron-shell': {
    offset: 700,
    count: 2,
    spec: 'electron/shell.spec.ts',
    what: '0 hub on the domain venue.test over plain HTTP (resolved only inside the shell), 1 nothing listens (a hub that cannot be reached)',
  },
  // 0.16.0 service order (track SO).
  'plan-headers': { offset: 710, count: 1, spec: 'plan-headers.spec.ts', what: 'hub' },
  'pro7-hotkeys': { offset: 711, count: 1, spec: 'pro7-hotkeys.spec.ts', what: 'hub' },
  'stage-rtl': { offset: 712, count: 1, spec: 'stage-rtl.spec.ts', what: 'hub' },
  // 0.16.0 robustness (track RB): the hub's venue bench page (ORDO_BENCH_PAGE=on).
  'bench-page': { offset: 713, count: 1, spec: 'bench-page.spec.ts', what: 'hub with the bench page on' },
  'plan-loops': { offset: 747, count: 1, spec: 'plan-loops.spec.ts', what: 'hub' },
  'list-swipe': { offset: 714, count: 1, spec: 'list-swipe.spec.ts', what: 'hub' },
  'accounts-tabs': {
    offset: 715,
    count: 2,
    spec: 'accounts-tabs.spec.ts',
    what: '0 hub with accounts, 1 the pretend Google',
  },
  'live-touch': { offset: 981, count: 1, spec: 'live-touch.spec.ts', what: 'hub' },
  'touch-holds': { offset: 720, count: 1, spec: 'touch-holds.spec.ts', what: 'hub' },
  'phone-decks': {
    offset: 982,
    count: 16,
    spec: 'phone/decks.spec.ts',
    what: '0 webkit-iphone (hub, the pretend Google), 2 chromium-android (the same); 4 and 6 test 2, 5 and 7 test 3 (hub); from 8 on, test 4+k: 8+2k webkit-iphone, 9+2k chromium-android (hub)',
  },
  'live-notices': { offset: 969, count: 1, spec: 'live-notices.spec.ts', what: 'hub' },
  'phone-import': {
    offset: 204,
    count: 2,
    spec: 'phone/import.spec.ts',
    what: '0 webkit-iphone, 1 chromium-android (hub)',
  },
  'phone-words': {
    offset: 733,
    count: 4,
    spec: 'phone/words.spec.ts',
    what: 'test k: 2k webkit-iphone, 2k+1 chromium-android',
  },
  'phone-plans': {
    offset: 737,
    count: 4,
    spec: 'phone/plans.spec.ts',
    what: 'test k: 2k webkit-iphone, 2k+1 chromium-android',
  },
  'phone-musician': {
    offset: 741,
    count: 4,
    spec: 'phone/musician.spec.ts',
    what: '0 webkit-iphone (hub, the pretend Google), 2 chromium-android (the same)',
  },
  'countdown-timers': { offset: 748, count: 1, spec: 'countdown-timers.spec.ts', what: 'hub' },
  'theme-offer': { offset: 122, count: 1, spec: 'theme-offer.spec.ts', what: 'hub' },
  'guard-rails': { offset: 749, count: 1, spec: 'guard-rails.spec.ts', what: 'hub' },
  pinned: { offset: 750, count: 1, spec: 'pinned.spec.ts', what: 'hub' },
  rooms: { offset: 751, count: 3, spec: 'rooms.spec.ts', what: 'a hub for each test' },
  'pro7-again': {
    offset: 755,
    count: 9,
    spec: 'pro7-again.spec.ts',
    what: 'test k: k (a hub), 8 the pretend Google of the last one',
  },
  'phone-folders': {
    offset: 764,
    count: 2,
    spec: 'phone/plan-folders.spec.ts',
    what: '0 webkit-iphone, 1 chromium-android (a hub each)',
  },
  'phone-revamp-cujs': {
    offset: 660,
    count: 2,
    spec: 'phone/revamp-cujs.spec.ts',
    what: 'hub per phone project',
  },
  history: { offset: 754, count: 1, spec: 'history.spec.ts', what: 'hub' },
  // Without the hub (design/42): a hub and the network in front of it for each test (`venue.ts`).
  'venue-services': {
    offset: 903,
    count: 20,
    spec: 'venue-services.spec.ts',
    what: '2k the network, 2k+1 hub',
  },
  'venue-golive': { offset: 845, count: 4, spec: 'venue-golive.spec.ts', what: '2k the network, 2k+1 hub' },
  'venue-laptop': { offset: 775, count: 16, spec: 'venue-laptop.spec.ts', what: '2k the network, 2k+1 hub' },
  'venue-ready': { offset: 791, count: 8, spec: 'venue-ready.spec.ts', what: '2k the network, 2k+1 hub' },
  'venue-content': {
    offset: 799,
    count: 24,
    spec: 'venue-content.spec.ts',
    what: '2k the network, 2k+1 hub',
  },
  'venue-spare': { offset: 823, count: 6, spec: 'venue-spare.spec.ts', what: '2k the network, 2k+1 hub' },
  'venue-running': {
    offset: 829,
    count: 16,
    spec: 'venue-running.spec.ts',
    what: '2k the network, 2k+1 hub',
  },
  'venue-ipad': { offset: 923, count: 12, spec: 'venue-ipad.spec.ts', what: '2k the network, 2k+1 hub' },
  'retreat-weekend': {
    offset: 853,
    count: 4,
    spec: 'retreat-weekend.spec.ts',
    what: '2k the network, 2k+1 hub',
  },
  'venue-home': { offset: 857, count: 8, spec: 'venue-home.spec.ts', what: '2k the network, 2k+1 hub' },
  'venue-files': { offset: 897, count: 6, spec: 'venue-files.spec.ts', what: '2k the network, 2k+1 hub' },
  journeys: { offset: 865, count: 32, spec: 'journeys.spec.ts', what: '2k the network, 2k+1 hub' },
  'music-playlists': { offset: 766, count: 1, spec: 'music-playlists.spec.ts', what: 'hub' },
  cast: { offset: 767, count: 1, spec: 'cast.spec.ts', what: 'hub' },
  worship: { offset: 27, count: 2, spec: 'worship.spec.ts', what: '0 the demo as Pages serves it, 1 hub' },
  'worship-live': {
    offset: 133,
    count: 2,
    spec: 'worship-live.spec.ts',
    what: '0 hub, 1 the pretend Google (e2e/bandweek.ts)',
  },
  'worship-plan': {
    offset: 135,
    count: 2,
    spec: 'worship-plan.spec.ts',
    what: '0 hub, 1 the pretend Google',
  },
  'worship-songs': {
    offset: 137,
    count: 2,
    spec: 'worship-songs.spec.ts',
    what: '0 hub, 1 the pretend Google',
  },
  'worship-stage': {
    offset: 141,
    count: 2,
    spec: 'worship-stage.spec.ts',
    what: '0 hub, 1 the pretend Google',
  },
  'worship-set': {
    offset: 139,
    count: 2,
    spec: 'worship-set.spec.ts',
    what: '0 hub, 1 the pretend Google',
  },
  'worship-away': {
    offset: 143,
    count: 2,
    spec: 'worship-away.spec.ts',
    what: '0 hub, 1 the pretend Google',
  },
  'worship-late': {
    offset: 154,
    count: 3,
    spec: 'worship-late.spec.ts',
    what: '0 hub, 1 the pretend Google, 2 a hub without people, for a PIN',
  },
  'worship-booth': {
    offset: 147,
    count: 2,
    spec: 'worship-booth.spec.ts',
    what: '0 hub, 1 the pretend Google',
  },
  'worship-rest': {
    offset: 149,
    count: 3,
    spec: 'worship-rest.spec.ts',
    what: '0 hub, 1 the pretend Google, 2 the pretend push service',
  },
  'decks-practice': { offset: 152, count: 1, spec: 'decks-practice.spec.ts', what: 'hub' },
  'decks-handout': { offset: 153, count: 1, spec: 'decks-handout.spec.ts', what: 'hub' },
  sections: { offset: 42, count: 2, spec: 'sections.spec.ts', what: '0 set up and run, 1 old plans' },
  triggers: { offset: 44, count: 6, spec: 'triggers.spec.ts', what: 'hub per test' },
  'pro7-sections': { offset: 72, count: 1, spec: 'pro7-sections.spec.ts', what: 'hub' },
  'next-background': { offset: 73, count: 1, spec: 'next-background.spec.ts', what: 'hub' },
  'pro7-music': { offset: 768, count: 1, spec: 'pro7-music.spec.ts', what: 'hub' },
  'guest-decks': { offset: 935, count: 2, spec: 'guest-decks.spec.ts', what: 'hub' },
  'decks-away': {
    offset: 937,
    count: 30,
    spec: 'decks-away.spec.ts',
    what: '3k the network, 3k+1 hub, 3k+2 the pretend Google',
  },
  'phone-present': {
    offset: 970,
    count: 6,
    spec: 'phone/present.spec.ts',
    what: 'test k: 2k webkit-iphone, 2k+1 chromium-android',
  },
  'ipad-present': {
    offset: 976,
    count: 3,
    spec: 'ipad/present.spec.ts',
    what: 'one hub per tablet project (webkit-ipad, webkit-ipad-portrait, chromium-tablet)',
  },
  'back-fidelity': { offset: 968, count: 1, spec: 'back-fidelity.spec.ts', what: 'hub' },
  'phone-back-fidelity': {
    offset: 979,
    count: 2,
    spec: 'phone/back-fidelity.spec.ts',
    what: 'one hub per phone project slot',
  },
  'live-bible': { offset: 604, count: 1, spec: 'live-bible.spec.ts', what: 'hub' },
} as const satisfies Record<string, Row>;

export type PortRow = keyof typeof PORT_TABLE;

/** FNV-1a (32 bit) of a string: a stable hash of the checkout's path, the same in every worker. */
export function pathHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The default base for a checkout at `root`: 16000 + 1000 x (hash mod 15). */
export function defaultBase(root: string): number {
  return DEFAULT_BASE_MIN + 1000 * (pathHash(root) % DEFAULT_BASE_SLOTS);
}

/** This checkout's root (the folder above e2e/), resolved, so a symlinked path hashes like the real one. */
function checkoutRoot(): string {
  const dir = fileURLToPath(new URL('..', import.meta.url));
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

/** The base from the environment: ORDO_E2E_PORT_BASE, else CI's, else this checkout's default. */
export function portBase(
  env: Record<string, string | undefined> = process.env,
  root = checkoutRoot(),
): number {
  const set = env.ORDO_E2E_PORT_BASE;
  if (set !== undefined && set !== '') {
    const n = Number(set);
    if (!Number.isInteger(n) || n < 1024 || n + PORT_SPAN > 65_536)
      throw new RangeError(`ORDO_E2E_PORT_BASE=${set}: a whole number from 1024 to ${65_536 - PORT_SPAN}`);
    return n;
  }
  if (env.CI || env.ORDO_CI) return CI_PORT_BASE;
  return defaultBase(root);
}

export const PORT_BASE = portBase();

/** Port `i` of a row: base + offset + i. Asking past the row's count throws (add the port to the table). */
export function portOf(row: PortRow, i = 0): number {
  const r: Row = PORT_TABLE[row];
  if (!Number.isInteger(i) || i < 0 || i >= r.count)
    throw new RangeError(`e2e port row '${row}' has ${r.count} port(s); #${i} is not one (e2e/ports.ts)`);
  return PORT_BASE + r.offset + i;
}

/** The shared web server's port (playwright.config.ts, helpers.ts PORT): ORDO_E2E_PORT, else the table's. */
export const SHARED_PORT = sharedPort();

function sharedPort(): number {
  const set = process.env.ORDO_E2E_PORT;
  if (set === undefined || set === '') return portOf('shared');
  const n = Number(set);
  if (!Number.isInteger(n) || n < 1 || n > 65_535) throw new RangeError(`ORDO_E2E_PORT=${set}: not a port`);
  return n;
}
