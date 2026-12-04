# 77. Ticket: the existing no-LO e2e specs at the flip (pin off or keep on), and the env leak fix

Read at origin/claude/gallant-cray-w126y8 by `git show`, 2026-12-04 00:50-00:57Z. Nothing was run. Builds on guidance 4 A1
and 15 #1/#4 (mechanism not repeated: unset ORDO_PRERENDER follows the constant; `wholeSlidesFor` = prerender && !LO).
"CHECK" = one run at the flip decides; the default choice is given so the work can start without it.

## 1. Change 0 (do first, one commit, before the flip, behaviour-neutral): one helper, no `process.env` writes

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
