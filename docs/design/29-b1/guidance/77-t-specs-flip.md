# 77. Ticket: the existing no-LO e2e specs at the flip (pin off or keep on), and the env leak fix

Read at origin/claude/gallant-cray-w126y8 by `git show`, 2026-12-04 00:50-00:57Z. Nothing was run. Builds on guidance 4 A1
and 15 #1/#4 (mechanism not repeated: unset ORDO_PRERENDER follows the constant; `wholeSlidesFor` = prerender && !LO).
"CHECK" = one run at the flip decides; the default choice is given so the work can start without it.

## 1. Change 0 (do first, one commit, before the flip; NOT behaviour-neutral for the 11 kept-on files: their hubs turn on here, by design, see section 4): one helper, no `process.env` writes

`e2e/pptxlive.ts:21-26` today:
```ts
export async function pptxHub(port: number): Promise<HubProcess> {
  const hub = HubProcess.fresh(port);
  hub.env.ORDO_FONTS_DIR = process.env.ORDO_FONTS_DIR ?? '/usr/share/fonts';
  await hub.start();
```
Change to:
```ts
/** `env`: this hub's own variables (HubProcess.env: never written into `process.env`, so nothing leaks to a later hub). */
export async function pptxHub(port: number, env: Record<string, string> = {}): Promise<HubProcess> {
  const hub = HubProcess.fresh(port);
  hub.env.ORDO_FONTS_DIR = process.env.ORDO_FONTS_DIR ?? '/usr/share/fonts';
  Object.assign(hub.env, env);
  await hub.start();
  return hub;
}
/** A hub without LibreOffice. `prerender`: 'off' = the plan of before B1 (the guard's cut); 'on' = the shipped default. */
export const liteHub = (port: number, prerender: 'on' | 'off', env: Record<string, string> = {}) =>
  pptxHub(port, { ORDO_LIBREOFFICE: 'off', ORDO_PRERENDER: prerender, ...env });
```
`prerender` is a REQUIRED argument on purpose: no no-LO hub can be started without the author saying which plan the
spec is about (that is the whole defect of A1). Pin 'on' explicitly too (not "auto"): then a gate run with
`ORDO_PRERENDER=off` exported (guidance 15 #2's both-ways lever) cannot silently turn a "kept on" spec into an off one,
and the spec reads the same before and after the flip commit. Consequence to record: after this ticket the exported-env
lever reaches only the shared web-server hub and LO own hubs.

Why the leak is real (hubproc.ts:66-80 spreads `...process.env` before `this.env`): every site below writes
`process.env.ORDO_LIBREOFFICE='off'` around `pptxHub()`. Sites with NO try/finally: if `hub.start()` throws (port
busy, health timeout), the variable stays 'off' for the worker and every later own hub of that worker is silently
no-LO, which after the flip also means whole slides:
- pptx-lineart.spec.ts:80-84, effect-units.spec.ts:179-183, editor-whole.spec.ts:58-62 (beforeAll), pptx-text.spec.ts:92-96,
  pptx-preview.spec.ts:118-119 (restore only at :154-155, and the hub is `HubProcess.fresh` started in between),
  pptx-native.spec.ts:426-427 (restore at :469-470 in a finally that starts AFTER `pptxHub` at :428: a throwing start leaks),
  pptx-preview.spec.ts:52-53 same shape for ORDO_CHROMIUM (restore :105-106) -> `hub.env.ORDO_CHROMIUM = chromium.executablePath()`.
  Sites with try/finally (no leak, but replace anyway for one shape): pptx-guard:162-169, live-frame:286-295,
  units-live:129-138, pptx-dense:116-124, pptx-tables:79-88, pptx-table-edit:64-73, pptx-decor:155-162.
  sw2-seams.spec.ts:173-179 already uses hub.env (only add the ORDO_PRERENDER line).

Guard test (add to the existing vitest of e2e helpers, e2e/ports.test.ts or a new e2e/envleak.test.ts):
name "no spec writes ORDO_* into process.env"; read every e2e/**/*.spec.ts, assert no match of
`/process\.env\.ORDO_[A-Z_]+\s*=[^=]/` and no `delete process.env.ORDO_`. Second test "every hub without LibreOffice
says which ORDO_PRERENDER": every file that contains `ORDO_LIBREOFFICE` with `'off'` also contains `ORDO_PRERENDER` or
`liteHub(`. Red-first: run it before converting the files (13 files listed red); mutation after: restore
pptx-text.spec.ts:92-96 -> red naming that file.

## 2. Per spec: line, decision, assertion (14 files, 19 hub starts)

Rule used: PIN OFF where the assertion is about what the IMPORT stores under the pre-B1 guard (class/missing/object
counts); KEEP ON where the assertion is about what a SCREEN or the editor draws, or the deck is light (no record either
way). Result: 3 files off, 11 on. Comment to put above every off pin, same words each time:
`// Q120: pictures are on by default since B1 (0.13.0); this test is about the plan of before (the guard's cut), so it pins ORDO_PRERENDER=off. The on plan of the same deck: pptx-prerender-import.spec.ts.`

| spec            | replace lines                                                        | call                                                                                                                       | assertion change                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pptx-guard      | 162-169 (test at :155)                                               | `liteHub(NOLO_PORT,'off')`                                                                                                 | none at :181-184 (hybrid, missing decoration, 16 images) - they are the off plan. Rename the test: "...without LibreOffice and with pictures off the guard's left-out pictures are listed, as before". Add after :175 `expect(caps.prerender.state).toBe('off')` (field confirmed: routes.ts:664 `prerender: {state, setting}`; same line as pptx-prerender-import.spec.ts:294). Add the matching `toBe('on')` line in every kept-on spec that already reads capabilities        |
| pptx-dense      | 116-124 (helper), used :133                                          | `liteHub(port,'off')`                                                                                                      | none. :162 `missing` contains 'slide:detail', :170 'element:shapes', :148 class in native/hybrid are importer limits under the guard; whole-slide planning would change `missing` (CHECK). Also keeps the 900 s deck off the bake. Header comment: the on plan of dense decks is the prerender arms' subject                                                                                                                                                                     |
| pptx-decor      | 155-162 (test :147)                                                  | `liteHub(PORT,'off')`                                                                                                      | none: `missing` == [] (:76) and decoration files are the decoration path, and the deck is parsed in the OPERATOR, whose parse follows the hub (pptxImport.ts:103): on would move both sides at once. CHECK; if the on run stores the same slide, switch to 'on'                                                                                                                                                                                                                  |
| live-frame      | 286-295 (helper), used :309 beforeAll                                | `liteHub(port,'on')`                                                                                                       | KEEP :387/:449 `framesMade >= 1`, :470 `toBe(0)`, pixel checks unchanged. Add in beforeAll after the import: stored crowded slide has `prerender` defined; and at the end of (A): the hub's picture listing for the presentation is empty (no operator page is open, so nothing bakes) - this states the path under test = "record, capability on, no row" (plan 1.7 C11). A red here after the flip is a PRODUCT defect (stand-in armed for a no-row cue), not a spec to update |
| units-live      | 129-138 (helper), used :206 and :295                                 | `liteHub(port,'on')`                                                                                                       | KEEP :252/:279 `flipLate <= 17`, :257/:281 `<= 1000`, :264 `late >= 1`, :326 `made >= 3`, :332 late unchanged. Add at :122-124 (beside `class` 'native'): `expect(slides[0].prerender).toBeDefined()`. These bounds are exactly where B1's +150 ms stand-in would show: do not widen them; a fail goes to C1                                                                                                                                                                     |
| pptx-lineart    | 80-84                                                                | `liteHub(PORT,'on')`                                                                                                       | KEEP :91 class native, :116 ink, :148 SSIM floor on both windows (3840 2d included). Add after :91 record defined; after :151 listing empty. If SSIM at 3840 drops, a picture was shown (1920 upscaled): check the listing assertion first                                                                                                                                                                                                                                       |
| effect-units    | 179-183 (second test, :166; the hub at :107 is an LO hub: untouched) | `liteHub(port,'on')`                                                                                                       | KEEP :189 `['native']` and the harness comparison; same two added assertions                                                                                                                                                                                                                                                                                                                                                                                                     |
| editor-whole    | 58-62 (beforeAll)                                                    | `liteHub(PORT,'on')`                                                                                                       | KEEP `[data-whole-note]` toHaveText(NOTE) at :326/:373 (attribute locator: the new Drawing card cannot collide). This is the one kept-on spec WITH an operator page, so the bake runs: (C) goes live at :308 and a picture may land. The editor canvas is not fed by pictures, so (E)/(F) pixels must not move; if they flake on 2 CPUs, attribute with `?bake=off` once (15 #5) and report, do not pin                                                                          |
| sw2-seams       | 175 (already hub.env)                                                | add `hub.env.ORDO_PRERENDER = 'on';` at :176                                                                               | none. (A) makes its 230 squares by API (:99 POST presentations), not by import: no record, plan unchanged. (B) :285 is "prerender-store x a GO" with the floor: on is its subject                                                                                                                                                                                                                                                                                                |
| pptx-tables     | 79-88 (helper), used :310 :340 :465 :480                             | `liteHub(port,'on')`                                                                                                       | none expected (light decks, no record). Add one line where slides are read: every slide `prerender` undefined - "a light deck on an on hub stores no record"                                                                                                                                                                                                                                                                                                                     |
| pptx-table-edit | 64-73, used :171 :260                                                | `liteHub(port,'on')`                                                                                                       | none; goes live at :214/:309 with light slides                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| pptx-text       | 92-96                                                                | `liteHub(PORT,'on')`                                                                                                       | none at :136-141; same "no record" line                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| pptx-native     | 426-427 + delete restore :469-470                                    | `liteHub(LITE_PORT,'on')` at :428                                                                                          | none at :465 `missing` == ['chart'] (CHECK: chart slide is not heavy)                                                                                                                                                                                                                                                                                                                                                                                                            |
| pptx-preview    | 118-119 and :154-155; also :52-53/:105-106                           | `hub.env.ORDO_LIBREOFFICE='off'; hub.env.ORDO_PRERENDER='on'` on the `HubProcess.fresh` there; `hub.env.ORDO_CHROMIUM=...` | none (import screen text, 501)                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

CHECK list for the one flip run (retries 0, 2 CPUs, same container as the main baseline): pptx-decor/pptx-dense
on-vs-off stored slide; that lineArtDeck and the crowded live-frame deck really get a record on (if not, the added
`toBeDefined` is red and the spec was never affected: drop the line, keep the pin).

## 3. Tests that prove the pins (red-first)

- pptx-guard off pin: mutation = change `'off'` to `'on'` in the liteHub call -> :181 red (class not hybrid /
  missing differs), as pptx-prerender-import.spec.ts:257 vs :288 already shows the two plans differ. If it stays
  green, the pin is not needed and the comment is false: remove it.
- kept-on record assertions (live-frame, units-live, pptx-lineart, effect-units): mutation = `'on'` -> `'off'` ->
  `prerender toBeDefined` red. Before the flip commit and with Change 0 only, they are green already (explicit on),
  which is the point: the flip commit then changes NO existing spec's hub.
- envleak guard (section 1): red before conversion, green after.
- Product mutation for the kept-on screens (shows the specs guard C11): in the output's cue arm, force the stand-in
  path for a slide with a record and no row -> units-live :252/:257 or live-frame :387 red. If green, the specs do not
  see the stand-in and the picture arms must carry that check.

## 4. Order and dependencies

1. Change 0 (pptxlive.ts helper + 14 files + envleak test) on the branch BEFORE the flip; run the 14 files once at
   constant false: all green, off-pinned and on-pinned alike (on-pinned ones are the early flip run of A1, for free).
   Any red among the 11 on files here is the A1 finding, found without the flip and without the shared hub changing.
2. Fix or route each red (C1 for stand-in/timing, D for W33) - never by pinning off without the Q120 comment and a line
   in the PR body.
3. Flip commit: no e2e file changes for these 14. Re-run the 14 once more (only the shared hub and LO hubs moved).
4. docs/design/23-testing.md: table "own no-LO hubs: 3 pinned off (pptx-guard, pptx-dense, pptx-decor), 11 on; the
   helper requires the choice". ports.ts `what` strings of the 14 rows: add "ORDO_PRERENDER=on|off" as bake/raster rows
   have (ports.ts:284-312), ports.test.ts will not mind.
   Depends on: nothing from C1 for step 1 except the listing route used by the "listing empty" lines (exists on the
   branch: bake.spec.ts uses it; copy its call). Conflicts: prerender.spec.ts authors (guidance 24) should use `liteHub`
   too, so land Change 0 first.
