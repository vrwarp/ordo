# 78. First e2e arms as Playwright sketches: e2e/prerender.spec.ts (Q125 jump, stall S2-S4, P1, S7a-c) + m11, m18, m23-m25

Advisor, read-only, at origin/claude/gallant-cray-w126y8. Nothing run. Builds on guidance 24 (sections 0, "stall",
"stand-in / Q125 jump", "P1", "S7") and 23 step 3 (S1-S4 table). Not repeated here: tags, gate counts, runtimes.
Verified on the branch: e2e/prerender.spec.ts does NOT exist; e2e/armhelpers.ts does NOT exist; flipring.ts has
assertNoDrops:42, holdVerdict:160, classifyLost:238, FRAME_MS:341 but no standInFlips; reportonly.ts:16 ArmName has
'S7','stall','P1' but no 'standin'; ports.ts:302 row `prerender` (0 hub no-LO, 1 second hub, 2 proxy, 3 spare);
host-protocol.ts:184-193 ChaosHooks has only optional `stallAsset?`; prerender-seed.ts has keyOf:42 ({not}),
picturePng:85, seedPicture:131, seedBothSizes:166 (no corrupt-bytes option).
ASSUMED (not on the branch; guidance 24 section 0 items 1, 2, 4 must land first): ring 'flip' has
`what: 'picture'|'fallback'|'standin'|'hold'` and `gen`; ring kind 'replace'; trace kinds 'go','standin','respawn',
'stall', `jobKind` and `cancelled` on jobstart/jobend; `__ordo.ring()/trace()`; `chaos.pictureDelay/pictureFail/
fallbackFail`. Every sketch below fails loudly (throws) when one is absent; none skips.

## 1. Prerequisites, in order (each is its own commit, before any arm)

P-a. Contract (T0/C1): the fields above in packages/renderer/src/picture-contract.ts:213-221 (RingRecord) and
apps/output/src/picture-contract.ts:94-105 (LinkTraceKind); host-protocol.ts:184 add
`pictureDelay?(ms: number, stage: 'decode'|'deliver'): void; pictureFail?(key: string|'all', atMs: number): void;
     fallbackFail?(): void; fallbackDelay?(ms: number): void`. `stage:'deliver'` matters: see m25 below.
P-b. e2e/flipring.ts: add `standInFlips` (+ unit tests in the file's test, mutation e16 per guidance 24):
```ts
export type StandIn = {
  cue: number;
  gen: number;
  at: number;
  replacedAt?: number;
  replacedBy?: 'picture' | 'fallback';
};
export function standInFlips(ring: RingSnapshot, o: { arm: string; cues?: readonly number[] }): StandIn[] {
  assertNoDrops(ring, 'flip ring', o.arm);
  const out: StandIn[] = [];
  for (const r of ring.records) {
    if (r.kind === 'flip' && r.what === 'standin' && (!o.cues || o.cues.includes(r.cue)))
      out.push({ cue: r.cue, gen: r.gen, at: r.at });
    if (r.kind === 'replace') {
      // or: a 'flip' of the same cue+gen with another `what`
      const s = out.findLast((x) => x.cue === r.cue && x.gen === r.gen && x.replacedAt === undefined);
      if (!s)
        throw new Error(`${o.arm}: replace of cue ${r.cue} gen ${r.gen} with no stand-in shown before it`);
      s.replacedAt = r.at;
      s.replacedBy = r.what;
    }
  }
  return out;
}
```
     Unit cases: none; one unreplaced; one replaced; replace matching by gen not only cue (revisit A,B,A); a replace
     without a stand-in throws; dropped>0 throws.
P-c. e2e/armhelpers.ts (new), used by every arm:
```ts
export type Snap = {
  ring: RingSnapshot;
  trace: LinkTraceSnapshot;
  gos: (GoMark & { gen: number })[];
  takenAt: number;
  compositor: string;
  res: string;
  hooks: string[];
};
export async function snap(page: Page, arm: string): Promise<Snap> {
  const raw = await page.evaluate(async () => {
    const o = (window as any).__ordo;
    if (typeof o.ring !== 'function' || typeof o.trace !== 'function') return null;
    return { ring: await o.ring(), trace: await o.trace(), t: o.telemetry() };
  });
  if (!raw) throw new Error(`${arm}: contract: __ordo.ring/trace missing (test mode)`);
  assertNoDrops(raw.ring, 'flip ring', arm);
  assertNoDrops(raw.trace, 'link trace', arm);
  if (raw.ring.records.some((r) => r.kind === 'flip' && (r.what === undefined || r.gen === undefined)))
    throw new Error(`${arm}: contract: RingRecord.what missing`);
  const gos = raw.trace.records
    .filter((r) => r.kind === 'go')
    .map((r) => ({ cue: r.cue, at: r.mono, gen: r.gen }));
  for (const f of raw.ring.records.filter((r) => r.kind === 'flip')) {
    // clock domains, guidance 24 0.3
    const g = gos.findLast((x) => x.gen === f.gen);
    if (!g || f.at < g.at - 1)
      throw new Error(`${arm}: clock domains differ (flip ${f.at} before its GO ${g?.at})`);
  }
  return {
    ring: raw.ring,
    trace: raw.trace,
    gos,
    takenAt: raw.ring.takenAt,
    compositor: raw.t.compositor,
    res: raw.t.res,
    hooks: [],
  };
}
export const flipsOf = (s: Snap, cue: number, gen?: number) =>
  s.ring.records.filter(
    (r) =>
      (r.kind === 'flip' || r.kind === 'replace') && r.cue === cue && (gen === undefined || r.gen === gen),
  );
export const goOf = (s: Snap, cue: number) => {
  const g = s.gos.findLast((x) => x.cue === cue);
  if (!g) throw new Error(`no GO for cue ${cue} in the trace`);
  return g;
};
export async function hook<K extends string>(page: Page, name: K, ...args: unknown[]): Promise<void> {
  const ok = await page.evaluate(
    ([n, a]) => {
      const c = (window as any).__ordo.chaos;
      if (typeof c[n as string] !== 'function') return false;
      c[n as string](...(a as unknown[]));
      return true;
    },
    [name, args] as const,
  );
  if (!ok) throw new Error(`contract: __ordo.chaos.${name} is not wired (C1)`); // fail, never skip
}
```
P-d. reportonly.ts:16 add `'standin'` to ArmName and to its exhaustive test (always blocking at 1080).
P-e. prerender-seed.ts:131 `seedPicture` opts: add `bytes?: Buffer` (raw body) for the corrupt case; unit test
"bytes given are PUT unchanged". If the hub validates PNG on PUT (check apps/hub/src/prerenders.ts PUT handler:
if it refuses, corrupt must instead be made by `chaos.pictureFail(key, 0)`; state which in the test title).

## 2. File skeleton (e2e/prerender.spec.ts)

```ts
import { type Page, expect, test } from '@playwright/test';
import {
  HOLD_BOUND_MS,
  PICTURE_FIRST_DRAW_MS,
  WATCHDOG_E2E_LIMIT_MS,
  WATCHDOG_E2E_STALL_MS,
} from '../apps/output/src/picture-contract.ts';
import { flipsOf, goOf, hook, snap } from './armhelpers.ts';
import { FRAME_MS, holdVerdict, standInFlips } from './flipring.ts';
import { HubProcess } from './hubproc.ts';
import { expectCue, go, hubApi, launchOutputs, login } from './linkhelpers.ts'; // as chaos-output.spec.ts:8
import { portOf } from './ports.ts';
import { keyOf, seedBothSizes, seedPicture } from './prerender-seed.ts';
import { gatedWith, reportOnlyFor } from './reportonly.ts';

const PORT = portOf('prerender', 0);
const Q = '?renderer=2d&res=1920x1080';
/** RECONSTRUCTION (Q125 "about 0.6-1.3 s"): 1.3 s x 1.5. Listed in the PR. */
const STANDIN_REPLACE_MS = 2000;
/** Stall: full slide after GO; under the Supervisor's 5 s restart (guidance 23). Provisional: 2x worst of 10 runs. */
const STALL_FULL_SLIDE_MS = 3000;
let hub: HubProcess;
test.beforeAll(async () => {
  hub = HubProcess.fresh(PORT);
  hub.env.ORDO_LIBREOFFICE = 'off';
  hub.env.ORDO_PRERENDER = 'on';
  await hub.start();
  // assert capabilities: LO off, prerender on (guidance 15.3-4); throw otherwise
});
test.afterAll(() => hub.stop());
/** A 12-cue pictured deck, pictures seeded BEFORE Go live (noise 0.35); returns ids and keys per cue. */
async function pictured(api, n = 12): Promise<{ pid: string; slides: string[]; keys: string[] }> {
  /* import + seedBothSizes each */
}
const holdOf = (s, cue) => {
  const g = goOf(s, cue);
  const f = flipsOf(s, cue, g.gen)[0];
  if (!f) throw new Error(`cue ${cue}: never flipped`);
  const gu = s.trace.records.find((r) => r.kind === 'giveup' && r.gen === g.gen);
  return { f, g, v: holdVerdict({ holdMs: f.at - g.at, giveupLatenessMs: gu?.lateness }, HOLD_BOUND_MS) };
};
```
Constants verified in apps/output/src/picture-contract.ts: PICTURE_FIRST_DRAW_MS:18, HOLD_BOUND_MS:27,
WATCHDOG_E2E_LIMIT_MS:65, WATCHDOG_E2E_STALL_MS:68 (FRAME_MS via flipring.ts:341); never literals 150/183.3.
`go` in e2e/linkhelpers.ts:115 is `go(page)` = operator Next only. The sketches write `go(page, cue)`: add to
armhelpers.ts `goTo(operatorPage, cue)` (click the cue in the operator list, the real jump path; NOT injectDelta)
and `next(operatorPage)`; GOs are sent from the OPERATOR page, snap() reads the OUTPUT page: `liveOn()` must return
both `{ op, out }` and the sketches' single `page` stands for the right one of the two. `telemetry/state/assetGen/
centrePixel` are thin page.evaluate wrappers over `__ordo.telemetry()/state()` (shape: chaos-output.spec.ts:25-40).

## 3. Arms

### 3.1 standin-prepared (case 1) and Q125 jump (case 2, 3)

```ts
test('stand-in: prepared cues never show a stand-in', async ({ browser }) => {
  await gatedWith(
    'standin',
    reportOnlyFor('standin', false, '1920x1080'),
    async () => {
      const { page } = await liveOn(browser, deck); // cue 0 live, cue 1 armed
      for (let c = 1; c <= 10; c++) {
        await go(page, c);
        await page.waitForTimeout(1500);
      }
      const s = await snap(page, 'standin');
      expect(s.gos.length, 'GOs judged === GOs sent').toBe(10);
      expect(standInFlips(s.ring, { arm: 'standin' }).length, 'stand-in flips on prepared cues').toBe(0);
      expect(s.trace.records.filter((r) => r.kind === 'giveup').length).toBe(0);
      for (let c = 1; c <= 10; c++) {
        const h = holdOf(s, c);
        expect(['picture', 'fallback']).toContain(h.f.what);
        expect(h.v.ok, h.v.line).toBe(true);
      }
      return { ok: true, lines: [] };
    },
    { deadlineMs: 60_000 },
  );
});

test('Q125 jump: stand-in at +150..183.3, then the full slide within the bound', async ({ browser }) => {
  const { page } = await liveOn(browser, deck, 2); // cue 2 live, 3 armed; 9 never armed
  await hook(page, 'pictureDelay', 600, 'deliver'); // no-LO: makes "unprepared" deterministic
  await hook(page, 'fallbackDelay', 600);
  await go(page, 9);
  await page.waitForTimeout(STANDIN_REPLACE_MS + 500);
  const s = await snap(page, 'standin');
  const g = goOf(s, 9);
  const fl = flipsOf(s, 9, g.gen);
  expect(fl[0].what, 'first presentation of the jumped-to cue').toBe('standin');
  expect(fl[0].at - g.at, 'not before the give-up').toBeGreaterThanOrEqual(PICTURE_FIRST_DRAW_MS - 1);
  expect(holdOf(s, 9).v.ok, holdOf(s, 9).v.line).toBe(true); // <= 183.3 after Q112/Q116 subtraction
  const si = standInFlips(s.ring, { arm: 'standin', cues: [9] });
  expect(si.length, 'stand-in shown exactly once').toBe(1);
  expect(si[0].replacedBy, 'replaced by the full slide').toMatch(/^(picture|fallback)$/);
  expect(si[0].replacedAt! - g.at, 'GO to full slide').toBeLessThanOrEqual(STANDIN_REPLACE_MS);
  expect(si[0].replacedAt! - g.at).toBeGreaterThanOrEqual(600 - FRAME_MS); // the hook really applied
  console.log(
    `standin: jump GO->standin ${(si[0].at - g.at).toFixed(1)} ms, GO->full ${(si[0].replacedAt! - g.at).toFixed(1)} ms`,
  );
  // Q129 content: photo-centre pixel equals placeholder colour during the stand-in is sampled in a second run
  // (page.screenshot at GO+300) and differs after replace; keep as a separate expect, not timing.
});

test('Q125 jump away: a result that lands after the cue stopped being live is never flipped', async ({
  browser,
}) => {
  const { page } = await liveOn(browser, deck, 2);
  await hook(page, 'pictureDelay', 800, 'deliver');
  await hook(page, 'fallbackDelay', 800);
  await go(page, 9);
  await page.waitForTimeout(300); // stand-in shown at about +150
  await hook(page, 'pictureDelay', 0, 'deliver');
  await hook(page, 'fallbackDelay', 0); // only cue 9's result is late
  await go(page, 3);
  await page.waitForTimeout(2000);
  const s = await snap(page, 'standin');
  const g9 = goOf(s, 9),
    g3 = goOf(s, 3);
  expect(standInFlips(s.ring, { arm: 'standin', cues: [9] }).length).toBe(1);
  // vacuity guard: cue 9's result DID arrive at the render side after the GO away (else nothing was tested)
  const late = s.trace.records.filter(
    (r) => r.kind === 'send' && r.gen === g9.gen && r.role !== 'standin' && r.mono > g3.at,
  );
  if (late.length === 0) throw new Error('void: no late result for cue 9 was delivered after the GO away');
  expect(
    flipsOf(s, 9).filter((r) => r.at > g3.at),
    'flip/replace of cue 9 after cue 3 went live',
  ).toEqual([]);
  expect(holdOf(s, 3).v.ok).toBe(true);
  const last = s.ring.records.filter((r) => r.kind === 'flip' || r.kind === 'replace').at(-1)!;
  expect(last.cue, 'the screen ends on the live cue').toBe(3);
});
```
Design point for C1: `pictureDelay(ms,'deliver')` must hold the FINISHED result (after jobend, cancel no longer
possible) before posting to render. With a decode-stage delay cancelSuperseded removes the job and m25 can never go
red (the guard above then throws "void", which is the intended alarm). If the link drops a late result itself
(before render), the guard reads the link's 'drop'/'stale' trace record instead of 'send': pick one and pin it.

### 3.2 Stall S2, S3, S4 (guidance 23 step 3)

```ts
async function stallCase(page, when: 'afterGo' | 'beforeGo') {
  const gen0 = await assetGen(page); // __ordo.state().workers[name==='asset'].generation
  await hook(page, 'pictureDelay', 5000, 'decode'); // B has only its stand-in: the chain needs the asset worker
  if (when === 'beforeGo') {
    await hook(page, 'stallAsset', WATCHDOG_E2E_STALL_MS);
    await page.waitForTimeout(30);
  }
  await go(page, B);
  if (when === 'afterGo') {
    await page.waitForTimeout(30);
    await hook(page, 'stallAsset', WATCHDOG_E2E_STALL_MS);
  }
  await page.waitForTimeout(5000);
  const s = await snap(page, 'stall');
  const g = goOf(s, B);
  const fl = flipsOf(s, B, g.gen);
  expect(fl[0].what).toBe('standin'); // give-up path, not the watchdog
  expect(holdOf(s, B).v.ok, holdOf(s, B).v.line).toBe(true);
  const stall = s.trace.records.filter((r) => r.kind === 'stall'),
    resp = s.trace.records.filter((r) => r.kind === 'respawn');
  expect(stall.length, 'stall verdicts').toBe(1);
  expect(resp.length, 'respawns in 5 s').toBe(1); // m11 reddens HERE (0 with watchdog off)
  expect(resp[0].mono - stall[0].lastBeat, 'last beat -> respawn').toBeLessThanOrEqual(WATCHDOG_E2E_LIMIT_MS);
  const full = fl.find((r) => r.what === 'picture' || r.what === 'fallback');
  expect(full, 'full slide after the respawn').toBeTruthy();
  expect(full!.at - g.at, 'GO -> full slide').toBeLessThanOrEqual(STALL_FULL_SLIDE_MS); // m11 reddens here too (5-6 s)
  expect(full!.at).toBeGreaterThan(resp[0].mono); // no old-generation result flipped
  expect(await assetGen(page)).toBe(gen0 + 1);
  console.log(
    `stall ${when}: respawn ${(resp[0].mono - stall[0].lastBeat).toFixed(0)} ms, full ${(full!.at - g.at).toFixed(0)} ms`,
  );
}
test('stall S2: asset thread blocked just after a GO to a stand-in-only cue', ...stallCase(page, 'afterGo'));
test(
  'stall S3: asset thread already blocked at the GO, stand-in in the render slot',
  ...stallCase(page, 'beforeGo'),
);
test('stall S4: asset thread blocked while the live cue is fully shown', async ({ browser }) => {
  // cue A live and fully shown ('picture'), next cue NOT armed (last cue of the deck: nothing is wanted)
  const before = await snap(page, 'stall');
  await hook(page, 'stallAsset', WATCHDOG_E2E_STALL_MS);
  await page.waitForTimeout(3000);
  const s = await snap(page, 'stall');
  expect(
    s.ring.records.filter((r) => (r.kind === 'flip' || r.kind === 'replace') && r.seq > before.ring.seq),
  ).toEqual([]);
  expect((await state(page)).keys.live).toEqual(liveKeysBefore);
  expect(s.trace.records.filter((r) => r.kind === 'respawn').length).toBe(S4_RESPAWNS); // pinned rule: 0 if the
  // watchdog is armed only while a live cue waits; write the constant with the reading cited, not `<= 1`.
});
```
S3 needs the pictureDelay set while the cue is ARMED so only the stand-in is in the slot: set the hook before
arming (before the GO to B-1). pictureDelay on the stalled thread: after the respawn the new worker must NOT inherit
the hook (else full slide never comes): hook state lives in the page and is re-sent only if asked; assert and say so.

### 3.3 P1 (three tests, one per cause)

```ts
for (const cause of ['missing', 'corrupt', 'late'] as const)
  test(`P1 ${cause}: the fallback is shown when the picture cannot be had`, async ({ browser }) => {
    // missing: row listed, file removed after seeding (DELETE, or proxy row 2 answering 404 for that file URL)
    // corrupt: seedPicture(api, pid, { size: 1920, key, bytes: Buffer.from('not a png') })  (P-e) else pictureFail(key, 0)
    // late:    hook(page, 'pictureDelay', 400, 'deliver')
    await go(page, P);
    await page.waitForTimeout(1500);
    await go(page, P + 1);
    await page.waitForTimeout(1000);
    const s = await snap(page, 'P1');
    const g = goOf(s, P);
    const fl = flipsOf(s, P, g.gen);
    expect(holdOf(s, P).v.ok, 'first presentation within the hold bound').toBe(true);
    const fb = fl.find((r) => r.what === 'fallback');
    expect(fb, `expected what 'fallback' for cue ${P}`).toBeTruthy(); // m16 red here
    if (cause !== 'late') expect(fl.some((r) => r.what === 'picture')).toBe(false);
    const si = standInFlips(s.ring, { arm: 'P1', cues: [P] });
    expect(si.length).toBeLessThanOrEqual(1);
    if (si.length) expect(si[0].replacedAt! - g.at).toBeLessThanOrEqual(STANDIN_REPLACE_MS);
    if (cause !== 'late') expect((await telemetry(page)).pictureErrors, 'one error counted').toBe(1);
    expect(holdOf(s, P + 1).v.ok, 'next GO ok').toBe(true);
    await expect(page.locator('[data-error-banner]')).toHaveCount(0); // real selector: grep apps/output
    // final frame: ink share vs the live draw of the same slide on a ?picture=off page (not testPixelCue)
  });
```
'late' must also pin which wins when the picture lands after the fallback is shown: either one 'replace' to
'picture' or none; write the pinned reading as an exact count, not "0 or 1".

### 3.4 S7a-c with the new oracles

```ts
test('S7a: a picture error near the bound does not delay the fallback', async ({ browser }) => {
  await hook(page, 'pictureFail', keys[A], 140);
  await go(page, A);
  await page.waitForTimeout(1500);
  const s = await snap(page, 'S7');
  const g = goOf(s, A);
  expect(holdOf(s, A).v.ok).toBe(true); // first flip, ring time
  const js = s.trace.records.find(
    (r) => r.kind === 'jobstart' && r.jobKind === 'fallback' && r.gen === g.gen,
  );
  const je = s.trace.records.find((r) => r.kind === 'jobend' && r.jobKind === 'fallback' && r.gen === g.gen);
  expect(js!.mono - g.at, 'fallback posted AT the GO (Q119)').toBeLessThanOrEqual(FRAME_MS); // m18a red
  const fb = flipsOf(s, A, g.gen).find((r) => r.what === 'fallback');
  expect(fb!.at - je!.mono, 'fallback flipped when ready').toBeLessThanOrEqual(2 * FRAME_MS);
  expect((await telemetry(page)).pictureErrors).toBe(1);
});
test('S7b: jobs of a superseded GO are cancelled', async ({ browser }) => {
  await hook(page, 'pictureDelay', 1000, 'decode');
  await hook(page, 'fallbackDelay', 1000);
  await go(page, A);
  await page.waitForTimeout(100);
  await go(page, B);
  await page.waitForTimeout(2500);
  const s = await snap(page, 'S7');
  const gA = goOf(s, A),
    gB = goOf(s, B);
  const jobsA = s.trace.records.filter(
    (r) => r.gen === gA.gen && (r.kind === 'jobstart' || r.kind === 'jobend'),
  );
  expect(
    jobsA.filter((r) => r.kind === 'jobstart' && r.mono > gB.at),
    'A job started after newer GO',
  ).toEqual([]); // m6
  for (const e of jobsA.filter((r) => r.kind === 'jobend'))
    expect(e.cancelled, `A ${e.jobKind} job`).toBe(true);
  expect(
    jobsA.some((r) => r.kind === 'jobstart'),
    'void: A never started a job',
  ).toBe(true);
  expect(flipsOf(s, A).filter((r) => r.at > gB.at)).toEqual([]);
  expect(holdOf(s, B).f.cue).toBe(B);
});
test('S7c: after an edit the screen shows the new picture, never the old', async ({ browser }) => {
  // cue A live with picture RED (key k1). Edit the slide through the operator API; k2 = keyOf(api, pid, slide, { not: k1 });
  // seedBothSizes(api, pid, { key: k2, rgb: GREEN }); record tEdit = mono at the edit (page.evaluate performance.now in link clock)
  await expect.poll(async () => (await state(page)).keys.live.picture, { timeout: 5000 }).toBe(k2);
  const s = await snap(page, 'S7');
  const after = s.ring.records.filter((r) => (r.kind === 'flip' || r.kind === 'replace') && r.at > tEdit);
  expect(after.length, 'void: nothing flipped after the edit').toBeGreaterThan(0);
  expect(
    after.filter((r) => r.key === k1),
    'old key flipped after the edit',
  ).toEqual([]); // m18c by key
  expect(await centrePixel(page), 'pixel of the new picture').toEqual(GREEN); // m18c by pixel
});
```
S7c needs `key` on ring flip records (add to P-a if absent) or it falls back to state().keys + pixel only.
S7c's tEdit must be in the ring's clock: take it as the trace 'go'/'delta' record of the edit, not Date.now().

## 4. Mutations (committed patches under the mutation dir, each: Build line, named test, Expect line, revert+rebuild)

| id                                                                                                                     | patch (where)                                                               | red on           | expected message                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| m11                                                                                                                    | link watchdog never arms (C1 watchdog module: early return in its check)    | stall S2 AND S3  | "respawns in 5 s: expected 0 to be 1" and "GO -> full slide expected about 5500 to be <= 3000". NOT on the stand-in bound (stays green by design, Q129): the Expect line must say so. Fix plan section 6 row m11 "about 10 s" -> "about 5-6 s (Supervisor)". |
| m18a                                                                                                                   | fallback job posted 1500 ms after the GO (setTimeout around the post)       | S7a              | "fallback posted AT the GO: expected 1500 to be <= 16.7". First-flip bound stays green (stand-in at +150): say so.                                                                                                                                           |
| m18b = m6                                                                                                              | cancelSuperseded no-op (name which of the two call sites, G14.4e)           | S7b              | "A fallback job: expected false to be true" or "A job started after newer GO"                                                                                                                                                                                |
| m18c                                                                                                                   | picture cache key without the version part                                  | S7c              | "old key flipped after the edit" / pixel RED not GREEN                                                                                                                                                                                                       |
| m23                                                                                                                    | give-up handler ignores the held picture/fallback and flips the stand-in    | standin-prepared | "stand-in flips on prepared cues: expected N to be 0". If the give-up never fires for prepared cues (flip precedes +150), m23 must instead be "flip path prefers stand-in slot when both held": pick the one that is reachable and name it.                  |
| m24                                                                                                                    | render drops a picture/fallback that arrives for a cue showing its stand-in | Q125 jump        | "replaced by the full slide: expected undefined to match"                                                                                                                                                                                                    |
| m25                                                                                                                    | liveness check at replace removed (render: compare gen with live gen)       | Q125 jump away   | "flip/replace of cue 9 after cue 3 went live: expected [1 record] to equal []". Requires the 'deliver' delay stage; with only decode delay the test throws "void".                                                                                           |
| Each: 3 of 3 red on the named test only, other tests of the file green (m11 may also redden nothing else; S4 must stay |
| green under m11 only if S4_RESPAWNS is 0: if the pinned rule is 1, S4 is a second red: record it).                     |

## 5. Order and dependencies

1. P-a contract fields + hooks (C1/T0) -> 2. P-b standInFlips + unit + e16 -> 3. P-c armhelpers snap/hook (+ a vitest
   for snap's pure part: split `checkSnap(raw, arm)` out so the clock and what-missing throws are unit-tested) -> 4. P-d,
   P-e -> 5. skeleton + standin-prepared (first green proves ring/trace plumbing) -> 6. Q125 jump, jump away -> m23-m25
-> 7. stall S2/S3/S4 -> m11 -> 8. S7a-c -> m18a-c -> 9. P1 x3 (m16 from guidance 24). Do not write 6-9 before 5 is
   green once: every arm shares snap().
   Open decisions to pin before coding (each changes an exact number above): S4_RESPAWNS (0 or 1); P1 'late' replace
   count; where a late result is dropped (link or render) for the m25 guard; STALL_FULL_SLIDE_MS after 10 runs;
   whether the hub validates PNG on PUT (P-e).
