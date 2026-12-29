import { execFileSync } from 'node:child_process';
import { appendFileSync, renameSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { type APIRequestContext, type BrowserContext, type Page, expect, test } from '@playwright/test';
import type { LinkTraceRecord, LinkTraceSnapshot, RingRecord } from '../apps/output/src/picture-contract.ts';
import {
  HOLD_BOUND_MS,
  memoryCeilingMb,
  PICTURE_FIRST_DRAW_MS,
  PING_CONFIRM_MS,
  WATCHDOG_E2E_LIMIT_MS,
  WATCHDOG_E2E_STALL_MS,
} from '../apps/output/src/picture-contract.ts';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/index.ts';
import { armHGate, classifyGo, type HClass } from './armh-classify.ts';
import {
  armIOutcome,
  beatGaps,
  o11Judge,
  o11WarmLimit,
  watchdogVerdicts,
  bitmapCounts,
  giveupMarks,
  goMarks,
  goRecords,
  jobCosts,
  type Snap,
  snap,
} from './armhelpers.ts';
import { armIgnoredArgs, armLaunchArgs } from './chromiumargs.ts';
import { causalCheck, permitWaitLine, unattributedBound } from './causalcheck.ts';
import { presentationBody } from './bakefixtures.ts';
import {
  assertAllDrawn,
  type Classification,
  classifyLost,
  excusedVerdict,
  FRAME_MS,
  holdVerdict,
  quantile,
  s1Residue,
  standInFlips,
  standInPathMisses,
  standInReplaced,
} from './flipring.ts';
import { bitmapBalance, procPssReader, memBounds, sampleMemory } from './memsample.ts';
import {
  aaRate,
  armEFigures,
  censorWindow,
  chooseArmERule,
  type EWindow,
  powerRate,
  rankGate,
  type RawGo,
  rng,
} from './ranktest.ts';
import { gatedWith, hookedStandinHolds, mainAt3840, reportOnlyFor } from './reportonly.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { PNG } from './png.ts';
import { apiJson, cacheReady, cueOn, type OutputRec, roleWindow, telemetryOf } from './pptxlive.ts';
import { keyOf, type SeedApi, seedPicture } from './prerender-seed.ts';
import { TAG_3840 } from './wide.ts';

/**
 * B1 picture arms (Q124.a, ADR 0017), registered by
 * prerender.spec.ts (hub WITHOUT LibreOffice) and prerender-lo.spec.ts (hub WITH it), `pictureArms` below:
 * one output at 1920x1080 in test mode (Canvas 2D), a synthetic deck of pictured slides (text, a pre-render record
 * with no live set) whose 1920 pictures are seeded through the hub's PUT route before Go live (prerender-seed.ts),
 * GOs sent as the hub's live events. Every arm reads the link trace and the flip ring through `snap` (which fails
 * on a wrapped one) and judges each GO by its first flip record in the ring (`what`: picture, fallback, standin)
 * against the link's receipt of the GO (the trace 'go' record): hold = ring flip `at` - trace go `mono`, both
 * timeOrigin-based in one page, judged by holdVerdict (HOLD_BOUND_MS 183.3, with the give-up timer's own lateness).
 *
 * Hooks: the host's test-mode chaos (`__ordo.chaos`): `pictureDelay(ms, 'decode'|'deliver')`, `fallbackDelay`,
 * `pictureFail`, `stallAsset`. A hook that is not wired fails the arm (never a skip).
 *
 * Reconstructed (no recovered source): every threshold here except HOLD_BOUND_MS, PICTURE_FIRST_DRAW_MS and the
 * watchdog constants (owner-pinned) is named and listed in the PR as a reconstruction.
 */

const SLIDES = 14;
const Q = 'test=1&renderer=2d&res=1920x1080';
/**
 * Q153: arms J, K, L and N also run at 3840. Their timing there is report-only on every CPU count and hub (O32,
 * replacing Q108/Q114's and O27's rules); arm N's memory check at 3840 blocks at MEMORY_CEILING_3840_MB (O34).
 */
const RES_4K = '3840x2160';
/** Whether an arm query's `res` is the 3840 one. */
const width4k = (res: string) => res === RES_4K;
/** The arm query at `res` (the 2D compositor, as Q). */
const qAt = (res: string) => `test=1&renderer=2d&res=${res}`;
/** RECONSTRUCTION (Q125 "about 0.6-1.3 s"): GO to the full slide after a stand-in, 1.3 s x 1.5. */
const STANDIN_REPLACE_MS = 2000;
/**
 * Stall: GO to the full slide after the watchdog's respawn, under the Supervisor's own 5 s restart.
 * Pinned at 2x the worst of 16 measured S2/S3 runs (measured 2026-12-04: 412-1097 ms at taskset 0,1, worst
 * 1097 ms), rounded up (2200), plus Q146's ping wait (PING_CONFIRM_MS, 400: the respawn comes at most that much
 * later; EFix3); it stays under 4000.
 */
const STALL_FULL_SLIDE_MS = 2200 + PING_CONFIRM_MS;

type Chaos = {
  killWorker(name: 'render' | 'asset' | 'link'): void;
  stallAsset(ms: number): void;
  pictureDelay(ms: number, stage: 'decode' | 'run' | 'deliver'): void;
  pictureFail(key: string, atMs: number): void;
  fallbackDelay(ms: number): void;
  fallbackFail(on: boolean): void;
};
type OrdoWin = {
  __ordo: {
    chaos?: Partial<Chaos>;
    state(): {
      workers: { name: string; generation: number; restarts: number; lastReason?: string }[];
      held?: { live: string }[];
    };
    telemetry(): Record<string, unknown>;
  };
};

/**
 * B2 perf round 2 (plan §6 "B2 moving (P)": arm J/K-style timings and arm N memory with a moving slide): with
 * ARMS_MOVING=1 every arm slide also carries a step text box, its live set, so each GO takes a COMPOSITE (the step
 * box drawn over the picture, ADR 0018) through the same race, and the hub runs with ORDO_PRERENDER_MOVING=on. A
 * test-only diagnostic switch, OFF by default: unset (CI, the gate), the decks and verdicts are B1's as before.
 */
const MOVING = process.env.ARMS_MOVING === '1';

/**
 * Closing round (before 0.14.0: arm N's O34 memory at 3840 with WordArt and perf-2's kept shared file): with
 * ARMS_WORDART=1 (needs ARMS_MOVING=1) the step box is bent (Wave 1) and two bent titles (Arch Up, Inflate) join it in
 * the live set, above the pictured text and clear of it, so every composite draws three bent texts at the window's size
 * (each one's picture made ahead by an armed composite, kept in the sprite cache's 'warp' share). With ARMS_SHARED=1
 * each two neighbouring slides are seeded with the same picture file (a split reveal's steps over one still), so a
 * composite's file is `pictureShared` and the asset worker keeps it decoded for the next one (perf-2). Test-only
 * diagnostic switches, OFF by default: unset (CI, the gate), the decks and verdicts are as before.
 */
const WORDART = process.env.ARMS_WORDART === '1';
const SHARED = process.env.ARMS_SHARED === '1';
if (WORDART && !MOVING)
  throw new Error('ARMS_WORDART=1 needs ARMS_MOVING=1 (the bent texts are the live set)');

/** ARMS_WORDART: a bent title of slide `s` at `y`, live (drawn over the picture by each composite). */
function bentTitle(s: number, n: number, y: number, preset: string) {
  return {
    id: `pw${s}_${n}`,
    type: 'text',
    box: { x: 160, y, w: 1600, h: 150, rotation: 0 },
    text: `Bent title ${n + 1} of slide ${s + 1}`,
    style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: 72 },
    opacity: 1,
    warp: { preset },
  };
}

function pictured(s: number) {
  const steps = {
    id: `pst${s}`,
    type: 'text',
    box: { x: 120, y: 820, w: 1680, h: 200, rotation: 0 },
    text: `Step one of slide ${s + 1}\nStep two`,
    paras: [{}, { hidden: true }],
    style: { ...DEFAULT_LYRIC_STYLE },
    opacity: 1,
    ...(WORDART ? { warp: { preset: 'textWave1' } } : {}),
  };
  const bent = WORDART ? [bentTitle(s, 0, 20, 'textArchUp'), bentTitle(s, 1, 175, 'textInflate')] : [];
  return {
    id: `ps${s}`,
    objects: [
      {
        id: `pt${s}`,
        type: 'text',
        box: { x: 120, y: 340, w: 1680, h: 400, rotation: 0 },
        text: `Pictured slide ${s + 1}`,
        style: { ...DEFAULT_LYRIC_STYLE },
        opacity: 1,
      },
      ...(MOVING ? [steps] : []),
      ...bent,
    ],
    // A pre-rendered slide with no live set: the screens show its picture (design/29 §1.6). ARMS_MOVING: the step box
    // (ARMS_WORDART: and the bent titles).
    prerender: { why: ['count'], live: MOVING ? [steps.id, ...bent.map((b) => b.id)] : [] },
  };
}

/**
 * Void guard of every arm that is not a stall arm: no watchdog verdict and no respawn since `since` (mono). A chaos
 * hold of a live job longer than the hung limit, or a fresh worker judged silent, would otherwise let the arm pass
 * through the respawn path instead of the path it names (found with S7b, continuation 3).
 */
function noVerdict(s: Snap, since: number): void {
  verdictContext(s, since);
  expect(
    s.trace.records
      .filter((r) => (r.kind === 'respawn' || r.kind === 'stall') && r.mono >= since)
      .map((r) => [r.kind, r.why ?? '', r.gen, Math.round(r.mono - since)]),
    'void: the watchdog judged the asset worker during the arm',
  ).toEqual([]);
}

/** Prints the link's records in the 1.5 s before the first watchdog verdict since `since` (ARMS_DUMP: the whole snap). */
function verdictContext(s: Snap, since: number): void {
  const v = s.trace.records.find((r) => (r.kind === 'respawn' || r.kind === 'stall') && r.mono >= since);
  if (v && process.env.ARMS_DUMP)
    writeFileSync(process.env.ARMS_DUMP, JSON.stringify({ trace: s.trace.records, ring: s.ring.records }));
  if (v)
    console.log(
      `watchdog verdict at +${Math.round(v.mono - since)} ms; the link's records in the 1.5 s before it (ms from it): ${JSON.stringify(
        s.trace.records
          .filter((r) => r.mono > v.mono - 1500 && r.mono <= v.mono + 5 && r.kind !== 'beatgap')
          .map((r) => [
            r.kind,
            r.jobKind ?? r.why ?? r.what ?? '',
            r.role ?? '',
            r.cue,
            r.gen ?? '',
            r.key.slice(0, 20),
            Math.round(r.mono - v.mono),
          ]),
      )}`,
    );
}

/**
 * Timing arms record no screencast (JoinFix, O11): Playwright's trace screenshots make the GPU process composite
 * every frame in software, about 77 % of one core on a 2-CPU runner (Chrome trace: VizCompositorThread), which
 * starved the asset and render threads (tasks of 80-117 ms wall at 20-25 ms CPU) and showed as beat gaps of
 * 140-250 ms and missed frames. The trace keeps its actions and snapshots for a failure. Each spec file sets it at its
 * top level through `ARMS_USE` below (`test.use(ARMS_USE)`: Playwright refuses it inside a describe).
 */
export const ARMS_TRACE = { mode: 'retain-on-failure', screenshots: false, snapshots: true } as const;

/**
 * What both arm spec files pass to `test.use` at their top level, so their launches cannot drift: the trace above and
 * Q202's launch list (e2e/chromiumargs.ts `armLaunchArgs`): the config's switches less the SwiftShader GL switch, which
 * put every Canvas 2D draw of the arms' `renderer=2d` windows into SwiftShader's GPU process (CI nightly: arm N's GPU
 * process past its memory ceiling, arm J 3840 stalled in `newPage`). CHROMIUM_KEEP_GL_SWITCHES=1 keeps the switch.
 */
export const ARMS_USE = {
  trace: ARMS_TRACE,
  // Shared memory in RAM, as at a venue, not in files on the runner's disk.
  launchOptions: { args: armLaunchArgs(), ignoreDefaultArgs: armIgnoredArgs() },
};

/**
 * O59 (Q179): the arms' Chrome-trace switch, OFF by default and test-only (a diagnostic; it never changes a verdict).
 * With ARMS_CHROME_TRACE=<path prefix> set, each window that `runWindow` opens (arms J, K and L) is recorded by
 * Chromium's tracing (`browser.startTracing`, every page and worker of the browser, started before the window's page
 * is opened so its fresh workers' start-up is in it) into `<prefix>.<arm>.<n>.json`, n counting the windows of the
 * test process; the path is printed. Tracing costs CPU on the two pinned cores: a traced run is evidence for a
 * cause, never a timing baseline. Unset (CI, the gate), nothing is recorded and the arms run as before.
 */
const CHROME_TRACE = process.env.ARMS_CHROME_TRACE;
/** The categories recorded: the main, worker and pool threads' tasks, V8 compile/run and GC, decode, GPU. */
const CHROME_TRACE_CATEGORIES = [
  'toplevel',
  'blink',
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'v8',
  'v8.execute',
  'disabled-by-default-v8.gc',
  'gpu',
  'cc',
  'viz',
  'sequence_manager',
  'scheduler',
];
let chromeTraceN = 0;

async function chromeTraceStart(context: BrowserContext, arm: string): Promise<string | undefined> {
  if (!CHROME_TRACE) return undefined;
  const browser = context.browser();
  if (!browser) throw new Error('ARMS_CHROME_TRACE: the context has no browser to trace');
  const path = `${CHROME_TRACE}.${arm.replace(/\W+/g, '-')}.${++chromeTraceN}.json`;
  await browser.startTracing(undefined, { path, categories: CHROME_TRACE_CATEGORIES });
  console.log(`ARMS_CHROME_TRACE: window ${chromeTraceN} of arm ${arm} traced to ${path}`);
  return path;
}

async function chromeTraceStop(context: BrowserContext, path: string | undefined): Promise<void> {
  if (path) await context.browser()?.stopTracing();
}

/**
 * O11: print the run's longest gap between asset beats, fresh, warm and warm-bare (Q147) apart, the watchdog's pings
 * (Q146) and its confirmed verdicts and respawns; in a run with NO fault injected (no chaos hook, no stall) the arm
 * fails on what `o11Judge` names: a warm gap of the window's SILENT limit or more that is not one known one-turn draw
 * (Q147: such a draw with no confirmed verdict is printed, not failed), or any confirmed verdict or respawn. The
 * limit is the window's (Q143, `o11WarmLimit`): 160 ms at 1920x1080 (Q144), 400 ms at 3840x2160.
 */
function gapCheck(s: Snap, arm: string, faultFree: boolean): void {
  const g = beatGaps(s.trace);
  const limit = o11WarmLimit(s.res);
  const j = o11Judge(s.trace, s.res, faultFree);
  for (const l of j.lines) console.log(`O11 ${arm}: ${l}`);
  if (faultFree && g.warm.ms >= limit) {
    // What the window was doing around the gap (the record that set the longest warm gap ends it).
    const end = s.trace.records.find((r) => r.kind === 'beatgap' && !r.fresh && r.gapMs === g.warm.ms);
    if (end)
      console.log(
        `O11 ${arm}: records around the gap (ms from its end) ${JSON.stringify(s.trace.records.filter((r) => Math.abs(r.mono - end.mono) <= 300 && r.kind !== 'beatgap').map((r) => [r.kind, r.jobKind ?? r.what ?? r.why ?? '', r.role ?? '', r.cue, r.key.slice(0, 14), Math.round(r.mono - end.mono)]))}`,
      );
  }
  if (faultFree && watchdogVerdicts(s.trace).length > 0) verdictContext(s, 0);
  expect(j.fail, `O11 ${arm}`).toEqual([]);
}

/**
 * Closing round (3): the picture jobs' runs on the asset thread (the link trace's 'slice' records of `sliceOf` 'run':
 * one turn each), the longest of the live ones (sent with role 'live') and of all, against design/27 §13's 50 ms task.
 * A report line (the arms' 3840 timing is report-only, O32). NOT among them: a B2 composite's draw turn. It ends after
 * its job has left the picture queue (sink, then settled), and picture-decode.ts posts a slice only while the job is
 * running, so that turn is never traced; the line says so. The composite turn's guards are arm N's O11 warm beat gap
 * and asset.worker.test.ts's counted composite test (closing.md (3) has its one-off measurement).
 */
function pictureTurns(s: Snap, arm: string): string {
  const live = new Set(
    s.trace.records
      .filter((r) => r.kind === 'send' && r.jobKind === 'picture' && r.role === 'live')
      .map((r) => `${r.key}#${r.job}`),
  );
  const runs = s.trace.records.filter(
    (r) => r.kind === 'slice' && r.sliceOf === 'run' && r.from !== undefined && r.to !== undefined,
  );
  const ms = (r: LinkTraceRecord) => r.to! - r.from!;
  const sorted = runs.map(ms).sort((a, b) => a - b);
  const q = (f: number) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))]! : 0;
  const liveRuns = runs.filter((r) => live.has(`${r.key}#${r.job}`)).map(ms);
  const over = sorted.filter((x) => x > 50).length;
  return `${arm}: picture job turns ${sorted.length}, p50 ${q(0.5).toFixed(1)} ms, p95 ${q(0.95).toFixed(1)} ms, longest ${(sorted.at(-1) ?? 0).toFixed(1)} ms, over 50 ms ${over}; live (${liveRuns.length}) longest ${(liveRuns.length ? Math.max(...liveRuns) : 0).toFixed(1)} ms (composite draw turns not traced)`;
}

/** Options of one registration of the arms: which hub, its port, the describe's title. */
export type ArmsOptions = { lo: boolean; port: number; title: string };

/**
 * Registers the B1 picture arms for one hub (Q124.a): on the hub WITHOUT LibreOffice (prerender.spec.ts)
 * the PR-CI arms are untagged and the long ones @nightly; on the hub WITH LibreOffice (prerender-lo.spec.ts) every
 * arm is @nightly (it runs at retries 0 in nightly.yml, never in a retried shard). Each arm resets its own state
 * (a fresh service, its own window), so one failure never skips the rest (default mode, not serial).
 */
export function pictureArms(o: ArmsOptions): void {
  const PORT = o.port;
  type Body = Parameters<typeof test>[2];
  /** A PR-CI arm: untagged on the hub without LibreOffice, @nightly on the LibreOffice hub. */
  const arm = (title: string, body: Body) => test(title, o.lo ? { tag: '@nightly' } : {}, body);
  /** A long arm: @nightly on both hubs. */
  const nightly = (title: string, body: Body) => test(title, { tag: '@nightly' }, body);
  let hub: HubProcess;
  /** O61: an arm that opens a 3840 window also carries TAG_3840 (e2e/wide.ts); `arm` and `nightly` tags otherwise. */
  const arm3840 = (title: string, body: Body) =>
    test(title, { tag: o.lo ? ['@nightly', TAG_3840] : [TAG_3840] }, body);
  const nightly3840 = (title: string, body: Body) => test(title, { tag: ['@nightly', TAG_3840] }, body);
  /** The long arm registered at `res`: `nightly` at 1080, `nightly3840` at 3840. */
  const nightlyAt = (res: string) => (width4k(res) ? nightly3840 : nightly);
  let api: APIRequestContext;
  let playlistId = '';
  let deckId = '';
  /** Per slide: the hub key and the stored 1920 file (hash) seeded before Go live. */
  const seeded: { key: string; file: string }[] = [];
  let out: OutputRec;
  let evN = 0;

  const event = (e: Record<string, unknown>) =>
    apiJson(api, 'live/events', { post: { id: `b1-${Date.now()}-${evN++}`, event: e } });
  const goTo = (cue: number) => event({ k: 'go', cueIndex: cue, at: Date.now() });

  test.describe(o.title, () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only (the B1 output arms)');

    test.beforeAll(async () => {
      test.setTimeout(240_000);
      hub = HubProcess.fresh(PORT);
      if (!o.lo) hub.env.ORDO_LIBREOFFICE = 'off';
      hub.env.ORDO_PRERENDER = 'on';
      if (MOVING) hub.env.ORDO_PRERENDER_MOVING = 'on';
      await hub.start();
      api = await hubApi(PORT);
      if (MOVING) console.log('ARMS_MOVING: every arm slide is a moving slide (a composite per GO)');
      if (WORDART) console.log('ARMS_WORDART: three bent texts in every live set');
      if (SHARED) console.log('ARMS_SHARED: each two neighbouring slides share one picture file');
      const health = await apiJson<{ prerender?: string; libreoffice?: unknown }>(api, 'health');
      if (health.prerender !== 'on') throw new Error(`hub /health prerender is ${health.prerender}, not on`);
      // The hub is the one the arm names: LibreOffice available on the LO hub, absent off it.
      const caps = await apiJson<{ libreoffice: { state: string; version?: string } }>(api, 'capabilities');
      console.log(
        `arms hub (${o.lo ? 'with' : 'without'} LibreOffice): libreoffice ${JSON.stringify(caps.libreoffice)}, nproc ${availableParallelism()}`,
      );
      if ((caps.libreoffice.state === 'available') !== o.lo)
        throw new Error(
          `void: the hub's LibreOffice is ${caps.libreoffice.state}; this registration wants it ${o.lo ? 'available' : 'off'}`,
        );
      const deck = await apiJson<{ id: string }>(api, 'presentations', {
        post: presentationBody(
          'B1 pictured',
          Array.from({ length: SLIDES }, (_, s) => pictured(s)),
        ),
      });
      const seedApi = api as unknown as SeedApi;
      for (let s = 0; s < SLIDES; s++) {
        const r = await seedPicture(seedApi, deck.id, {
          size: 1920,
          slideId: `ps${s}`,
          // ARMS_SHARED: slides 2k and 2k+1 on one file (the same bytes).
          rgb: [((SHARED ? s - (s % 2) : s) * 53) % 200, 90, 150],
          noise: 0.35,
        });
        if (!r.ok) throw new Error(`seeding slide ${s}: ${r.status} ${r.message}`);
        seeded[s] = { key: r.key, file: r.file };
      }
      if (SHARED)
        console.log(`ARMS_SHARED: ${new Set(seeded.map((x) => x.file)).size} files for ${SLIDES} slides`);
      deckId = deck.id;
      const pl = await apiJson<{ id: string }>(api, 'playlists', {
        post: { name: 'B1 pictured', items: [{ id: 'deck', kind: 'presentation', presentationId: deck.id }] },
      });
      playlistId = pl.id;
      const outs = await apiJson<OutputRec[]>(api, 'settings/outputs');
      out = outs.find((x) => x.hostIndex === 1 && x.kind !== 'stage')!;
    });

    test.afterAll(() => hub?.kill());

    /**
     * Go live (a fresh service), open the output, wait for its cache, show cue `start` and let it settle. `beforeGo`:
     * what else the arm waits for before that first GO.
     */
    async function liveOn(
      context: BrowserContext,
      start = 0,
      filesMissing = 0,
      q = Q,
      beforeGo?: (p: Page) => Promise<void>,
    ): Promise<Page> {
      await event({ k: 'goLive', playlistId });
      const p = await roleWindow(context, PORT, out, { width: 1920, height: 1080 }, q);
      if (filesMissing === 0) await cacheReady(p);
      // every file but the ones the hub no longer has (they stay "not cached": the fill retries them)
      else
        await expect
          .poll(
            async () => {
              const t = await telemetryOf(p).catch(() => undefined);
              return !!t?.cache && t.cache.total > 0 && t.cache.ready >= t.cache.total - filesMissing;
            },
            { timeout: 90_000 },
          )
          .toBe(true);
      await p.bringToFront();
      await beforeGo?.(p);
      await goTo(start);
      await p.waitForTimeout(1500);
      return p;
    }

    /**
     * The output's bitmap counters at quiescence (polled until balanced or 5 s), judged by
     * `bitmapBalance`: every bitmap the workers made or received is closed, handed on, or held by a stack or a cache.
     * `minReceived` is the window's GO count: counters that were never installed read all zeros and fail.
     * BITMAP_LAYERS: the layers that hold bitmaps in these decks (the slide layer; RECONSTRUCTION, printed per run).
     */
    async function bitmapCheck(
      p: Page,
      arm: string,
      minReceived: number,
    ): Promise<ReturnType<typeof bitmapBalance>> {
      const BITMAP_LAYERS = 1;
      const read = async () =>
        bitmapBalance(await bitmapCounts(p), { arm, layers: BITMAP_LAYERS, minReceived });
      let v = await read();
      const until = Date.now() + 5000;
      while (!v.ok && Date.now() < until) {
        await p.waitForTimeout(100);
        v = await read();
      }
      console.log(v.line);
      return v;
    }

    async function endLive(p: Page): Promise<void> {
      await p.close();
      await event({ k: 'endService', at: Date.now() });
    }

    /** Call a chaos hook of the output window; an unwired one fails the arm. */
    async function hook<K extends keyof Chaos>(
      p: Page,
      name: K,
      ...args: Parameters<Chaos[K]>
    ): Promise<void> {
      const ok = await p.evaluate(
        ([n, a]) => {
          const c = (window as unknown as OrdoWin).__ordo.chaos as Record<string, (...x: unknown[]) => void>;
          if (!c || typeof c[n] !== 'function') return false;
          c[n](...a);
          return true;
        },
        [name, args] as [string, unknown[]],
      );
      if (!ok) throw new Error(`contract: __ordo.chaos.${name} is not wired (test mode)`);
    }

    const assetGen = (p: Page) =>
      p.evaluate(
        () =>
          (window as unknown as OrdoWin).__ordo.state().workers.find((w) => w.name === 'asset')?.generation ??
          -1,
      );

    /**
     * The cue the renderer holds live on the slide layer, from its key: a slide (`sl|..|<cue>|`), its stand-in
     * (`si:sl|..`) or its picture (`pic|<file>|..`, the file seeded for that cue). e2e/helpers.ts `shownSlideCue` reads
     * slide keys only (null for a picture).
     */
    /** The link worker's trace (test mode). */
    async function linkTrace(p: Page): Promise<LinkTraceSnapshot> {
      return p.evaluate(() =>
        (window as unknown as { __ordo: { trace: () => Promise<LinkTraceSnapshot> } }).__ordo.trace(),
      );
    }

    /**
     * Waits until the render worker holds the picture of `cue`, the armed one: the cue is prepared. A cached file is
     * not that yet: the picture is still to be decoded and handed over.
     */
    async function pictureHeld(p: Page, cue: number): Promise<void> {
      await expect
        .poll(
          async () => {
            const { records } = await linkTrace(p);
            const i = records.findLastIndex(
              (r) => r.kind === 'held' && r.what === 'picture' && r.cue === cue,
            );
            return i >= 0 && !records.slice(i).some((r) => r.kind === 'gone' && r.key === records[i]!.key);
          },
          { message: `the picture of cue ${cue} is held before its GO`, timeout: 15_000 },
        )
        .toBe(true);
    }

    async function heldCue(p: Page): Promise<number | null> {
      const key = await p
        .evaluate(() => (window as unknown as OrdoWin).__ordo.state().held?.[1]?.live ?? '')
        .catch(() => '');
      const m = /^(?:si:)?sl\|[^|]*\|[^|]*\|(\d+)\|/.exec(key);
      if (m) return Number(m[1]);
      const f = /^pic\|([^|]+)\|/.exec(key)?.[1];
      const i = f ? seeded.findIndex((x) => x.file === f) : -1;
      if (i < 0) console.log(`heldCue: no cue for the held key '${key.slice(0, 60)}'`);
      return i >= 0 ? i : null;
    }

    /** The last GO of `cue` the link received (its trace record). */
    function goOf(s: Snap, cue: number): LinkTraceRecord {
      const g = s.gos.findLast((x) => x.cue === cue);
      if (!g) throw new Error(`no GO of cue ${cue} in the trace`);
      return g;
    }

    /** The ring's flip records of the GO `g` (its link GO number), in order. */
    const flipsOf = (s: Snap, g: LinkTraceRecord): RingRecord[] =>
      s.ring.records.filter((r) => r.kind === 'flip' && r.go === g.go);

    /**
     * The worker's spans ('jobstart'/'jobend') of the jobs the link sent for the GO `g` (a span carries its key and
     * job number, not the GO: matched through the link's 'send' records).
     */
    function spansOf(s: Snap, g: LinkTraceRecord, kind?: LinkTraceRecord['jobKind']): LinkTraceRecord[] {
      const ids = new Set(
        s.trace.records
          .filter((r) => r.kind === 'send' && r.go === g.go && (kind === undefined || r.jobKind === kind))
          .map((r) => `${r.key}#${r.job}`),
      );
      return s.trace.records.filter(
        (r) => (r.kind === 'jobstart' || r.kind === 'jobend') && ids.has(`${r.key}#${r.job}`),
      );
    }

    /**
     * Polls the link trace until the picture job sent for the last GO of `cue` has ended uncancelled, for at most
     * `withinMs`; then returns (the arm's own vacuity guard, read from its snap, judges it).
     */
    async function pictureJobEnded(p: Page, cue: number, withinMs: number): Promise<void> {
      const until = Date.now() + withinMs;
      for (;;) {
        const trace = await linkTrace(p);
        const g = goRecords(trace).findLast((x) => x.cue === cue);
        if (g) {
          // spansOf reads only the trace.
          if (spansOf({ trace } as Snap, g, 'picture').some((r) => r.kind === 'jobend' && !r.cancelled))
            return;
        }
        if (Date.now() >= until) return;
        await p.waitForTimeout(20);
      }
    }

    /** The first presentation of a GO and its hold verdict (with the give-up timer's own lateness). */
    /**
     * GateFix3: the ring's go and flip records and the link's records from 1.5 s before the GO `g` to 0.5 s after it
     * (ms from the GO's receipt), printed when a check about that GO is about to fail, so the failure carries its own
     * evidence.
     */
    function aroundGo(s: Snap, g: LinkTraceRecord, label: string): string {
      const ms = (t: number) => Math.round((t - g.mono) * 10) / 10;
      const near = (t: number) => t >= g.mono - 1500 && t <= g.mono + 500;
      return `${label}: ring and link records around GO ${g.go} (cue ${g.cue}) ${JSON.stringify([
        ...s.ring.records
          .filter((r) => (r.kind === 'go' || r.kind === 'flip' || r.kind === 'seen') && near(r.at))
          .map((r) => ['R', r.kind, r.what, r.cue, r.go, r.flipSeq, r.drawn, ms(r.at)]),
        ...s.trace.records
          .filter((r) => near(r.mono) && r.kind !== 'beatgap' && r.kind !== 'slice')
          .map((r) => [
            'L',
            r.kind,
            r.jobKind ?? r.what ?? r.why ?? '',
            r.cue,
            r.go,
            r.key.slice(0, 14),
            ms(r.mono),
          ]),
      ])}`;
    }

    function holdOf(s: Snap, cue: number) {
      const g = goOf(s, cue);
      const f = flipsOf(s, g)[0];
      if (!f) {
        console.log(aroundGo(s, g, 'never flipped'));
        throw new Error(`cue ${cue} (GO ${g.go}): never flipped`);
      }
      const gu = s.trace.records.find((r) => r.kind === 'giveup' && r.go === g.go);
      // Q141: a stand-in hold also subtracts the GO's scheduled wait (how far its `at` was ahead of this window's hub
      // clock estimate: the give-up and the flip wait for it), clamped at 0; never a missed render frame. Other holds
      // print it only.
      const v = holdVerdict(
        {
          holdMs: f.at - g.mono,
          giveupLatenessMs: gu?.lateness,
          ...(f.what === 'standin' ? { schedMs: g.schedMs ?? 0 } : {}),
        },
        HOLD_BOUND_MS,
      );
      const line = `${v.line}; at ahead of hub clock ${g.schedMs ?? '?'} ms (rtt ${g.rttMs ?? '?'})`;
      return { g, f, v: { ...v, line } };
    }

    /**
     * The fallback of the GO `g` reached the screen in time (review test-honesty-1, plan row m18): its ring flip, less
     * the worker's own run of that fallback job (its 'jobstart' to 'jobend'), is within the hold bound of the GO. A
     * fallback posted late, or started late by the worker, flips late by that much and fails; the link's own 'fbstart'
     * record is not the oracle.
     */
    function fallbackInTime(
      s: Snap,
      g: LinkTraceRecord,
      fb: RingRecord,
      arm: string,
    ): { ok: boolean; line: string } {
      const sp = spansOf(s, g, 'fallback');
      const start = sp.find((r) => r.kind === 'jobstart');
      const end = sp.findLast((r) => r.kind === 'jobend' && !r.cancelled);
      const cost = start && end ? end.mono - start.mono : 0;
      const at = fb.at - g.mono;
      const ok = !!start && !!end && at - cost <= HOLD_BOUND_MS;
      return {
        ok,
        line:
          `${arm}: fallback on screen at +${at.toFixed(1)} ms, its draw ${cost.toFixed(1)} ms ` +
          `(started +${start ? (start.mono - g.mono).toFixed(1) : '?'}): ${(at - cost).toFixed(1)} <= ${HOLD_BOUND_MS.toFixed(1)} ${ok ? 'ok' : 'FAIL'}`,
      };
    }

    arm(
      'stand-in: prepared cues never show a stand-in; every first flip is the picture or the fallback within the bound',
      async ({ context }) => {
        test.setTimeout(180_000);
        // The checks at the end take in the first GO too, so its cue is prepared like the ten after it.
        const p = await liveOn(context, 0, 0, Q, (w) => pictureHeld(w, 0));
        try {
          for (let c = 1; c <= 10; c++) {
            await goTo(c);
            await p.waitForTimeout(1500);
          }
          const s = await snap(p, 'standin');
          gapCheck(s, 'standin-prepared', true);
          const lines: string[] = [];
          for (let c = 1; c <= 10; c++) {
            const h = holdOf(s, c);
            lines.push(`cue ${c}: ${h.f.what} ${h.v.line}`);
            expect(['picture', 'fallback'], `cue ${c} first flip`).toContain(h.f.what);
            expect(h.v.ok, h.v.line).toBe(true);
          }
          console.log(`standin-prepared (${s.compositor}):\n  ${lines.join('\n  ')}`);
          const standins = s.ring.records.filter((r) => r.kind === 'flip' && r.what === 'standin');
          expect(standins, 'stand-in flips on prepared cues').toEqual([]);
          expect(s.trace.records.filter((r) => r.kind === 'giveup')).toEqual([]);
        } finally {
          await endLive(p);
        }
      },
    );

    arm(
      'Q152 hotfix then GO: a live text fix of an off-air pictured slide is accepted; its GO shows the fixed words drawn live, no old picture',
      async ({ context }) => {
        // Review correctness-1, the critic's e2e case. Q152 (owner, replaces Q76.a for B1): the fix is accepted, the
        // slide's picture rows go stale (the link compares row.key) and the slide is drawn live with its new words.
        test.setTimeout(180_000);
        const cue = 6;
        // The cue before it is live: the pictured cue is armed (its picture prepared) when the fix comes.
        const oldWords = (
          await apiJson<{
            sections: { slides: { id: string; objects: { id: string; text?: string }[] }[] }[];
          }>(api, `presentations/${deckId}`)
        ).sections
          .flatMap((x) => x.slides)
          .find((x) => x.id === `ps${cue}`)!
          .objects.find((x) => x.id === `pt${cue}`)!.text;
        const p = await liveOn(context, cue - 1);
        try {
          const fixedWords = 'Fixed words';
          const r = await api.post('live/events', {
            data: {
              id: `b1-fix-${Date.now()}-${evN++}`,
              event: {
                k: 'slide.editText',
                presentationId: deckId,
                slideId: `ps${cue}`,
                objectId: `pt${cue}`,
                text: fixedWords,
              },
            },
          });
          console.log(`Q152 hotfix: the hub answered ${r.status()}`);
          expect(r.ok(), 'the hub took the fix').toBe(true);
          await goTo(cue);
          await p.waitForTimeout(1500);
          const live = await apiJson<{
            state: {
              resolved?: {
                presentations: Record<
                  string,
                  { sections: { slides: { id: string; objects: { id: string; text?: string }[] }[] }[] }
                >;
              };
              stalePictures?: { slideId: string; key: string }[];
            };
          }>(api, 'live');
          const held = live.state.resolved?.presentations[deckId]?.sections
            .flatMap((sec) => sec.slides)
            .find((sl) => sl.id === `ps${cue}`)
            ?.objects.find((ob) => ob.id === `pt${cue}`)?.text;
          const stale = (live.state.stalePictures ?? []).filter((x) => x.slideId === `ps${cue}`).length;
          const key = await p.evaluate(
            () => (window as unknown as OrdoWin).__ordo.state().held?.[1]?.live ?? '',
          );
          const s = await snap(p, 'standin');
          const cueFlips = s.ring.records
            .filter((x) => x.kind === 'flip' && x.cue === cue)
            .map((x) => x.what);
          console.log(
            `Q152 hotfix: service words '${held}', stale rows of the slide ${stale}, held key ${key.slice(0, 40)}, flips of cue ${cue} ${JSON.stringify(cueFlips)}`,
          );
          expect(held, "the service holds the fix's words").toBe(fixedWords);
          expect(stale, "the slide's picture row is stale").toBeGreaterThan(0);
          expect(await heldCue(p), 'the GO cue is on screen').toBe(cue);
          expect(key.startsWith('sl|'), `the slide is drawn live (held key ${key.slice(0, 40)})`).toBe(true);
          expect(cueFlips.includes('picture'), 'no picture of the old words was flipped').toBe(false);
        } finally {
          await endLive(p);
        }
        // The service's end put the fix into the deck (design/39 §6), so its seeded picture is of the old words. The
        // arms after this one share the deck: give it the old words back, and with them the picture.
        type Deck = { sections: { slides: { id: string; objects: { id: string; text?: string }[] }[] }[] };
        const read = async () => {
          const deck = await apiJson<Deck>(api, `presentations/${deckId}`);
          const object = deck.sections
            .flatMap((x) => x.slides)
            .find((x) => x.id === `ps${cue}`)!
            .objects.find((x) => x.id === `pt${cue}`)!;
          return { deck, object };
        };
        await expect
          .poll(async () => (await read()).object.text, {
            message: 'the fix is in the deck after the service',
          })
          .toBe('Fixed words');
        const { deck, object } = await read();
        object.text = oldWords;
        await apiJson(api, `presentations/${deckId}`, { put: deck });
        expect(
          await keyOf(api as unknown as SeedApi, deckId, `ps${cue}`),
          'the seeded picture is right again',
        ).toBe(seeded[cue]!.key);
      },
    );

    arm(
      'Q125 jump: an unprepared cue shows its stand-in at +150..183.3, then the full slide while live',
      async ({ context }) => {
        test.setTimeout(180_000);
        const p = await liveOn(context, 2);
        try {
          // Unprepared, deterministically on a hub without LibreOffice: the picture and the fallback are held back.
          await hook(p, 'pictureDelay', 600, 'deliver');
          await hook(p, 'fallbackDelay', 600);
          await goTo(9);
          await p.waitForTimeout(STANDIN_REPLACE_MS + 500);
          const s = await snap(p, 'standin');
          gapCheck(s, 'Q125 jump', false);
          const h = holdOf(s, 9);
          if (!h.v.ok) {
            // On a failure: the link trace and the flip ring around the hold (ms from the GO's receipt).
            console.log(
              'Q125 jump trace',
              JSON.stringify(
                s.trace.records
                  .filter((r) => r.mono > h.g.mono - 5 && r.mono < h.g.mono + 220)
                  .map((r) => [
                    r.kind,
                    r.what ?? '',
                    r.jobKind ?? '',
                    r.key.slice(0, 6),
                    Math.round((r.mono - h.g.mono) * 10) / 10,
                  ]),
              ),
            );
            console.log(
              'Q125 jump ring',
              JSON.stringify(
                s.ring.records
                  .filter((r) => r.at > h.g.mono - 5 && r.at < h.g.mono + 220)
                  .map((r) => ({ ...r, at: Math.round((r.at - h.g.mono) * 10) / 10 })),
              ),
            );
          }
          noVerdict(s, h.g.mono);
          const fl = flipsOf(s, h.g);
          expect(fl[0]!.what, 'first presentation of the jumped-to cue').toBe('standin');
          expect(fl[0]!.at - h.g.mono, 'not before the give-up').toBeGreaterThanOrEqual(
            PICTURE_FIRST_DRAW_MS - 1,
          );
          expect(h.v.ok, h.v.line).toBe(true);
          expect(
            fl.filter((r) => r.what === 'standin'),
            'stand-in shown exactly once',
          ).toHaveLength(1);
          const full = fl.find((r) => r.what === 'picture' || r.what === 'fallback');
          expect(full, 'replaced by the full slide').toBeTruthy();
          expect(full!.at - h.g.mono, 'GO to full slide').toBeLessThanOrEqual(STANDIN_REPLACE_MS);
          expect(full!.at - h.g.mono, 'the hook applied').toBeGreaterThanOrEqual(600 - FRAME_MS);
          console.log(
            `Q125 jump: GO->standin ${(fl[0]!.at - h.g.mono).toFixed(1)} ms, GO->${full!.what} ${(full!.at - h.g.mono).toFixed(1)} ms; ${h.v.line}`,
          );
        } finally {
          await endLive(p);
        }
      },
    );

    arm(
      'Q125 jump away: a result that lands after its cue stopped being live is never flipped',
      async ({ context }) => {
        test.setTimeout(180_000);
        const p = await liveOn(context, 2);
        try {
          await hook(p, 'pictureDelay', 800, 'deliver');
          await hook(p, 'fallbackDelay', 800);
          await goTo(9);
          await p.waitForTimeout(300); // the stand-in is shown at about +150
          // The jump waits for cue 9's picture job to end (decoded, now held 800 ms by the 'deliver' hook), so a late
          // result is really on its way. A fixed 300 ms lost that race on a stalled runner (a 346 ms beat gap, run
          // 50874129702), voiding the arm. The hooks are cleared only after it: 'deliver' is read when the picture is
          // handed on, so clearing them first would let it through undelayed.
          await pictureJobEnded(p, 9, 3000);
          await hook(p, 'pictureDelay', 0, 'deliver');
          await hook(p, 'fallbackDelay', 0);
          await goTo(3);
          await p.waitForTimeout(2000);
          const s = await snap(p, 'standin');
          gapCheck(s, 'Q125 jump away', false);
          const g9 = goOf(s, 9);
          const g3 = goOf(s, 3);
          noVerdict(s, g9.mono);
          expect(
            flipsOf(s, g9).filter((r) => r.what === 'standin'),
            'cue 9 showed its stand-in',
          ).toHaveLength(1);
          // Vacuity guard: cue 9's picture WAS decoded and handed on before the GO away (its job ended), so a late
          // result really was on its way to the renderer when cue 3 went live.
          const ended = spansOf(s, g9, 'picture').filter(
            (r) => r.kind === 'jobend' && !r.cancelled && r.mono < g3.mono,
          );
          if (ended.length === 0)
            throw new Error('void: cue 9 had no finished picture job before the GO away');
          const late = s.ring.records.filter((r) => r.kind === 'flip' && r.cue === 9 && r.at > g3.mono);
          expect(late, 'a flip of cue 9 after cue 3 went live').toEqual([]);
          const h3 = holdOf(s, 3);
          expect(h3.v.ok, h3.v.line).toBe(true);
          const last = s.ring.records.filter((r) => r.kind === 'flip').at(-1)!;
          expect(last.cue, 'the screen ends on the live cue').toBe(3);
        } finally {
          await endLive(p);
        }
      },
    );

    /** Stall S2/S3: the asset thread blocked around a GO to a cue whose picture and fallback are held back. */
    async function stallCase(context: BrowserContext, when: 'afterGo' | 'beforeGo') {
      const p = await liveOn(context, 4);
      try {
        const gen0 = await assetGen(p);
        // the cue's picture never comes in time: the chain needs the asset worker (its fallback) after the stall
        await hook(p, 'pictureDelay', 5000, 'decode');
        // and its fallback: only a respawned worker (which starts without the hooks) draws the full slide
        await hook(p, 'fallbackDelay', 5000);
        if (when === 'beforeGo') {
          await hook(p, 'stallAsset', WATCHDOG_E2E_STALL_MS);
          await p.waitForTimeout(30);
        }
        await goTo(11);
        if (when === 'afterGo') {
          await p.waitForTimeout(30);
          await hook(p, 'stallAsset', WATCHDOG_E2E_STALL_MS);
        }
        await p.waitForTimeout(5000);
        const s = await snap(p, 'stall');
        gapCheck(s, 'stall', false);
        const g = goOf(s, 11);
        const fl = flipsOf(s, g);
        const stalls = s.trace.records.filter((r) => r.kind === 'stall');
        const resp = s.trace.records.filter((r) => r.kind === 'respawn');
        const full = fl.find((r) => r.what === 'picture' || r.what === 'fallback');
        console.log(
          `stall ${when}: flips ${JSON.stringify(fl.map((r) => [r.what, Math.round(r.at - g.mono)]))}, stalls ${stalls.length}, respawns ${resp.map((r) => Math.round(r.mono - g.mono))}, stall records ${JSON.stringify(stalls.map((r) => [r.why, r.gen, r.cue, Math.round(r.mono - g.mono)]))}, gen ${gen0} -> ${await assetGen(p)}`,
        );
        if (resp.length !== 1)
          console.log(
            `stall ${when}: the page's link records up to the GO's flip (ms from the GO) ${JSON.stringify(s.trace.records.filter((r) => r.kind !== 'go' || r.cue >= 0).map((r) => [r.kind, r.jobKind ?? r.why ?? r.what ?? '', r.role ?? '', r.cue, r.gen ?? '', r.key.slice(0, 16), Math.round(r.mono - g.mono)]))}`,
          );
        expect(resp.length, 'respawns in 5 s').toBe(1);
        expect(resp[0]!.mono - g.mono, 'GO -> respawn').toBeLessThanOrEqual(WATCHDOG_E2E_LIMIT_MS);
        expect(full, 'the full slide after the respawn').toBeTruthy();
        expect(full!.at - g.mono, 'GO -> full slide').toBeLessThanOrEqual(STALL_FULL_SLIDE_MS);
        expect(full!.at, 'no result of the stalled generation').toBeGreaterThan(resp[0]!.mono);
        expect(await assetGen(p), 'one new asset generation').toBe(gen0 + 1);
        return { s, g, fl };
      } finally {
        await endLive(p);
      }
    }

    arm(
      'stall S2: the asset thread blocked just after a GO: the watchdog respawns it and the slide comes',
      async ({ context }) => {
        test.setTimeout(180_000);
        await stallCase(context, 'afterGo');
      },
    );

    arm(
      'stall S3: the asset thread already blocked at the GO: the watchdog respawns it and the slide comes',
      async ({ context }) => {
        test.setTimeout(180_000);
        await stallCase(context, 'beforeGo');
      },
    );

    arm(
      'stall S4: the asset thread blocked while the live cue is fully shown and nothing is wanted: no flip, no respawn',
      async ({ context }) => {
        test.setTimeout(180_000);
        // The last cue: nothing is armed after it. O4: the watchdog judges only with a live job outstanding, so a stall
        // with nothing wanted asks for no respawn (S4_RESPAWNS 0); the Supervisor's own 5 s limit is not reached in 3 s.
        const S4_RESPAWNS = 0;
        const p = await liveOn(context, SLIDES - 1);
        try {
          const before = await snap(p, 'stall');
          const shown = before.ring.records.filter((r) => r.kind === 'flip').at(-1);
          expect(shown?.cue, 'the last cue is shown').toBe(SLIDES - 1);
          expect(['picture', 'fallback']).toContain(shown!.what);
          await hook(p, 'stallAsset', WATCHDOG_E2E_STALL_MS);
          await p.waitForTimeout(3000);
          const s = await snap(p, 'stall');
          gapCheck(s, 'stall S4', false);
          const after = s.ring.records.filter((r) => r.kind === 'flip' && r.seq >= before.ring.seq);
          const t0 = before.trace.records.at(-1)?.mono ?? 0;
          console.log(
            `stall S4: watchdog records of the page (ms from the snapshot before the stall) ${JSON.stringify(s.trace.records.filter((r) => r.kind === 'stall' || r.kind === 'respawn').map((r) => [r.kind, r.why ?? '', r.gen, r.cue, Math.round(r.mono - t0)]))}`,
          );
          console.log(
            `stall S4: link records during the stall ${JSON.stringify(s.trace.records.filter((r) => r.seq >= before.trace.seq).map((r) => [r.kind, r.jobKind ?? r.why ?? '', r.role ?? '', r.cue, r.key.slice(0, 24), Math.round(r.mono - t0)]))}`,
          );
          expect(after, 'flips during the stall').toEqual([]);
          expect(s.trace.records.filter((r) => r.kind === 'respawn')).toHaveLength(S4_RESPAWNS);
          expect(s.trace.records.filter((r) => r.kind === 'stall')).toHaveLength(0);
        } finally {
          await endLive(p);
        }
      },
    );

    /** P1: the fallback is shown when the picture cannot be had (a jump, so nothing was prepared). */
    for (const cause of ['error', 'late'] as const)
      arm(
        `P1 ${cause}: the fallback is shown when the picture ${cause === 'error' ? 'fails to decode (chaos pictureFail, the corrupt-file path)' : 'comes late (deliver delay 400 ms)'}`,
        async ({ context }) => {
          test.setTimeout(180_000);
          const P = 7;
          const p = await liveOn(context, 2);
          try {
            if (cause === 'error') await hook(p, 'pictureFail', '*', 0);
            else await hook(p, 'pictureDelay', 400, 'deliver');
            await goTo(P);
            await p.waitForTimeout(1500);
            await hook(p, 'pictureFail', '', 0);
            await hook(p, 'pictureDelay', 0, 'deliver');
            await goTo(P + 1);
            await p.waitForTimeout(1000);
            const s = await snap(p, 'P1');
            gapCheck(s, 'P1 chaos', false);
            const h = holdOf(s, P);
            noVerdict(s, h.g.mono);
            const fl = flipsOf(s, h.g);
            console.log(
              `P1 ${cause}: ${JSON.stringify(fl.map((r) => [r.what, Math.round(r.at - h.g.mono)]))}; ${h.v.line}`,
            );
            expect(h.v.ok, `first presentation: ${h.v.line}`).toBe(true);
            expect(
              fl.filter((r) => r.what === 'fallback'),
              `the fallback of cue ${P}`,
            ).toHaveLength(1);
            // Pinned: a late picture replaces the fallback in place exactly once while its cue is live; a failed one never.
            expect(fl.filter((r) => r.what === 'picture')).toHaveLength(cause === 'late' ? 1 : 0);
            const si = fl.filter((r) => r.what === 'standin');
            expect(si.length).toBeLessThanOrEqual(1);
            const fb = fl.find((r) => r.what === 'fallback')!;
            expect(fb.at - h.g.mono, 'GO to the fallback').toBeLessThanOrEqual(STANDIN_REPLACE_MS);
            // A failed picture leaves the fallback the cue's content: it is on screen in time (the ring's flip).
            if (cause === 'error') {
              const t = fallbackInTime(s, h.g, fb, `P1 ${cause}`);
              console.log(t.line);
              expect(t.ok, t.line).toBe(true);
            }
            if (cause === 'error')
              expect(
                spansOf(s, h.g, 'picture').filter((r) => r.kind === 'jobend'),
                'the failed decode ended',
              ).not.toHaveLength(0);
            // The next GO is shown (its armed picture may have failed too under '*': it is then drawn on the base path,
            // which writes no flip record, so the screen's own cue mark is read).
            if (flipsOf(s, goOf(s, P + 1)).length > 0) {
              const n = holdOf(s, P + 1);
              expect(n.v.ok, `next GO: ${n.v.line}`).toBe(true);
            } else await expect.poll(() => cueOn(p), { timeout: 5000 }).toBe(P + 1);
          } finally {
            await endLive(p);
          }
        },
      );

    arm(
      'P1 missing: the fallback is shown when the picture is listed but its file is gone from the hub',
      async ({ context }) => {
        test.setTimeout(180_000);
        const P = 5;
        // The row stays listed; the stored file goes (restored after the test): the screen's fill gets a 404 for it.
        const f = seeded[P]!.file;
        const path = join(hub.dataDir, 'media', f.slice(0, 2), `${f}.png`);
        const aside = `${path}.aside`;
        renameSync(path, aside);
        let p: Page | undefined;
        try {
          p = await liveOn(context, 2, 1);
          await goTo(P);
          await p.waitForTimeout(1500);
          await goTo(P + 1);
          await p.waitForTimeout(1000);
          const s = await snap(p, 'P1');
          gapCheck(s, 'P1 missing', true);
          const h = holdOf(s, P);
          const fl = flipsOf(s, h.g);
          console.log(
            `P1 missing: ${JSON.stringify(fl.map((r) => [r.what, Math.round(r.at - h.g.mono)]))}; ${h.v.line}`,
          );
          expect(h.v.ok, `first presentation: ${h.v.line}`).toBe(true);
          expect(
            fl.filter((r) => r.what === 'fallback'),
            `the fallback of cue ${P}`,
          ).toHaveLength(1);
          expect(
            fl.filter((r) => r.what === 'picture'),
            'no picture of a missing file',
          ).toEqual([]);
          const si = standInFlips(s.ring, { arm: 'P1', cues: [P] });
          expect(si.length).toBeLessThanOrEqual(1);
          if (si.length) expect(si[0]!.replacedAt! - h.g.mono).toBeLessThanOrEqual(STANDIN_REPLACE_MS);
          const n = holdOf(s, P + 1);
          expect(n.v.ok, `next GO: ${n.v.line}`).toBe(true);
        } finally {
          renameSync(aside, path);
          if (p) await endLive(p);
        }
      },
    );

    arm(
      'S7a: a picture error near the bound does not delay the fallback: it was posted AT the GO (Q119)',
      async ({ context }) => {
        test.setTimeout(180_000);
        const A = 8;
        const p = await liveOn(context, 2);
        try {
          await hook(p, 'pictureFail', '*', 140);
          await goTo(A);
          await p.waitForTimeout(1500);
          const s = await snap(p, 'S7');
          gapCheck(s, 'S7a', false);
          const h = holdOf(s, A);
          expect(h.v.ok, h.v.line).toBe(true);
          const fbs = s.trace.records.find((r) => r.kind === 'fbstart' && r.go === h.g.go);
          expect(fbs, 'the fallback was started').toBeTruthy();
          expect(fbs!.mono - h.g.mono, 'fallback posted AT the GO (Q119)').toBeLessThanOrEqual(FRAME_MS);
          const fl = flipsOf(s, h.g);
          const fb = fl.find((r) => r.what === 'fallback');
          expect(fb, 'the fallback shown').toBeTruthy();
          const t = fallbackInTime(s, h.g, fb!, 'S7a');
          console.log(t.line);
          expect(t.ok, t.line).toBe(true);
          expect(
            fl.filter((r) => r.what === 'picture'),
            'no picture of a failed decode',
          ).toEqual([]);
          console.log(
            `S7a: fallback posted at +${(fbs!.mono - h.g.mono).toFixed(1)} ms; flips ${JSON.stringify(fl.map((r) => [r.what, Math.round(r.at - h.g.mono)]))}`,
          );
        } finally {
          await endLive(p);
        }
      },
    );

    arm(
      'S7b: the jobs of a superseded GO are cancelled; nothing of it flips after the newer GO',
      async ({ context }) => {
        test.setTimeout(180_000);
        const A = 6;
        const B = 10;
        const p = await liveOn(context, 2);
        try {
          // A's picture and fallback are held 300 ms, below the watchdog's 400 ms hung limit (JOB_HARD_LIMIT_MS): with
          // longer holds the watchdog respawned the worker and A's jobs died with it, so the test passed with both of
          // the link's cancel paths removed (m18b green, continuation 2). No respawn is allowed in this window below.
          await hook(p, 'pictureDelay', 300, 'decode');
          await hook(p, 'fallbackDelay', 300);
          await goTo(A);
          // 200 ms: A's stand-in (one short job, never held) has run before B, so B's cancel never races a start of it
          // in flight (a run at 15:10Z: A's sends at +50 on a busy link, its stand-in started at +121, the cancel
          // emitted at +112 still on its way); A's picture and fallback are held to +300, well after B.
          await p.waitForTimeout(200);
          await goTo(B);
          await p.waitForTimeout(2500);
          // The hooks off: a job of A still queued (not cancelled) would now run and end.
          await hook(p, 'pictureDelay', 0, 'decode');
          await hook(p, 'fallbackDelay', 0);
          await p.waitForTimeout(1500);
          const s = await snap(p, 'S7');
          gapCheck(s, 'S7b', false);
          const gA = goOf(s, A);
          const gB = goOf(s, B);
          const sendsA = s.trace.records.filter((r) => r.kind === 'send' && r.go === gA.go);
          expect(sendsA.length, 'void: A sent no job').toBeGreaterThan(0);
          const spansA = spansOf(s, gA);
          expect(
            spansA.filter((r) => r.kind === 'jobstart').length,
            'void: no job of A started',
          ).toBeGreaterThan(0);
          noVerdict(s, gA.mono); // A's jobs must not die with a respawned worker instead of by a cancel
          const startedA = spansA.filter((r) => r.kind === 'jobstart' && r.mono > gB.mono);
          console.log(
            `S7b: A sends ${JSON.stringify(sendsA.map((r) => [r.jobKind, r.role, Math.round(r.mono - gA.mono)]))}, A spans ${JSON.stringify(spansA.map((r) => [r.kind, r.jobKind, Math.round(r.mono - gA.mono), r.cancelled ?? false]))}, A cancels ${JSON.stringify(s.trace.records.filter((r) => (r.kind === 'pcancel' || r.kind === 'fbcancel') && r.cue === A).map((r) => [r.kind, Math.round(r.mono - gA.mono)]))}, B at +${Math.round(gB.mono - gA.mono)}`,
          );
          expect(startedA, 'a job of A started after the newer GO').toEqual([]);
          const cancels = s.trace.records.filter(
            (r) => (r.kind === 'pcancel' || r.kind === 'fbcancel') && r.cue === A && r.mono >= gB.mono,
          );
          expect(cancels.length, "A's picture and fallback cancelled at the newer GO").toBeGreaterThanOrEqual(
            2,
          );
          const deliveredA = spansA.filter(
            (r) => r.kind === 'jobend' && r.jobKind === 'picture' && !r.cancelled,
          );
          expect(deliveredA, 'a picture of A finished after all').toEqual([]);
          expect(
            s.ring.records.filter((r) => r.kind === 'flip' && r.cue === A && r.at > gB.mono),
            'a flip of A after the newer GO',
          ).toEqual([]);
          expect(holdOf(s, B).f.cue).toBe(B);
        } finally {
          await endLive(p);
        }
      },
    );

    arm(
      'S7c: after an edit of a shown slide the screen shows its new picture, never the old (same window, next service)',
      async ({ context }) => {
        test.setTimeout(180_000);
        // A service keeps the version it began with (design/39 §6): the edit comes between two
        // services, with the output window kept open, its cache holding the old picture's file.
        const A = 12;
        const GREEN = [20, 200, 60] as const;
        const p = await liveOn(context, A);
        try {
          const oldPic = `pic|${seeded[A]!.file}|1920`;
          const before = await snap(p, 'S7');
          expect(
            before.trace.records.some((r) => r.kind === 'flip' && r.cue === A && r.key === oldPic),
            'the old picture was shown before the edit',
          ).toBe(true);
          await event({ k: 'endService', at: Date.now() });
          const deck = await apiJson<{
            sections: { slides: { id: string; objects: { text?: string }[] }[] }[];
          }>(api, `presentations/${deckId}`);
          const slide = deck.sections.flatMap((x) => x.slides).find((x) => x.id === `ps${A}`)!;
          slide.objects[0]!.text = `Edited slide ${A + 1}`;
          await apiJson(api, `presentations/${deckId}`, { put: deck });
          const k2 = await keyOf(api as unknown as SeedApi, deckId, `ps${A}`, { not: seeded[A]!.key });
          // The next service, the edited slide with no picture yet: the hub lists the old picture as its stand-by
          // (prerenders.ts goLive), which a screen must never show for the edited slide: it draws it live.
          await event({ k: 'goLive', playlistId });
          await cacheReady(p);
          const tEdit = await p.evaluate(() => performance.timeOrigin + performance.now());
          await goTo(A);
          await p.waitForTimeout(1500);
          const early = (await snap(p, 'S7')).trace.records.filter(
            (x) => x.kind === 'flip' && x.mono > tEdit,
          );
          expect(early.length, 'void: the edited slide was not shown').toBeGreaterThan(0);
          expect(
            early.filter((x) => x.key === oldPic),
            'the old picture shown for the edited slide (its stand-by row)',
          ).toEqual([]);
          // Its new picture arrives during the service (the bake's PUT of a live key): it replaces the live draw.
          const r = await seedPicture(api as unknown as SeedApi, deckId, { size: 1920, key: k2, rgb: GREEN });
          if (!r.ok) throw new Error(`seeding the edited slide: ${r.status} ${r.message}`);
          seeded[A] = { key: k2, file: r.file };
          const newPic = `pic|${r.file}|1920`;
          await expect
            .poll(
              async () =>
                (await snap(p, 'S7')).trace.records.some(
                  (x) => x.kind === 'flip' && x.key === newPic && x.mono > tEdit,
                ),
              { timeout: 15_000 },
            )
            .toBe(true);
          await p.waitForTimeout(1000);
          const s = await snap(p, 'S7');
          gapCheck(s, 'S7c', true);
          const after = s.trace.records.filter((x) => x.kind === 'flip' && x.mono > tEdit);
          console.log(
            `S7c: flips after the GO of the edited slide ${JSON.stringify(after.map((x) => [x.what, x.key.slice(0, 14), Math.round(x.mono - tEdit)]))}`,
          );
          expect(
            after.filter((x) => x.key === oldPic),
            'the old picture flipped after the edit',
          ).toEqual([]);
          expect(after.at(-1)!.key, 'the screen ends on the new picture').toBe(newPic);
          // A point of the picture away from the text: the edited slide's picture is one colour (noise 0).
          const rgb = PNG.firstPixel(await p.screenshot({ clip: { x: 960, y: 100, width: 1, height: 1 } }));
          const d = Math.max(
            Math.abs(rgb.r - GREEN[0]),
            Math.abs(rgb.g - GREEN[1]),
            Math.abs(rgb.b - GREEN[2]),
          );
          expect(
            d,
            `pixel ${JSON.stringify(rgb)} is the new picture's ${JSON.stringify(GREEN)}`,
          ).toBeLessThanOrEqual(12);
        } finally {
          await endLive(p);
        }
      },
    );

    /**
     * Arm Q2 (plan Track E arm Q: "a pictured cue edited across a 3840 and a 1920 window on ONE hub: staleness across
     * sizes"): a 1920 window (Audience 1) and a 3840 window (`?res=3840x2160`, Audience 2, its own context) show
     * cue A's picture; the slide is edited between two services. In the next service neither window ever flips the
     * old picture for the edited slide, and once its new 1920 picture is stored (the only size the operator uploads)
     * both end on it: the 3840 window upscales the same 1920 file, never a 3840 one, and its colour is on the screen
     * at 90 % of the canvas. O11 last on both windows.
     */
    arm3840(
      'arm Q2: an edited slide across a 1920 and a 3840 window on one hub shows its new picture on both, never the old',
      async ({ context, browser }) => {
        test.setTimeout(240_000);
        const A = 10;
        const NEW_RGB = [210, 60, 40] as const;
        const oldPic = `pic|${seeded[A]!.file}|1920`;
        const p1 = await liveOn(context, A);
        const ctx2 = await browser.newContext();
        let p2: Page | undefined;
        try {
          // Another output of the hub (Audience 2, the same look): a second window of one output takes it over.
          const out2 = (await apiJson<OutputRec[]>(api, 'settings/outputs')).find((x) => x.hostIndex === 2)!;
          p2 = await roleWindow(
            ctx2,
            PORT,
            out2,
            { width: 1920, height: 1080 },
            'test=1&renderer=2d&res=3840x2160',
          );
          await cacheReady(p2);
          await goTo(A - 1);
          await p1.waitForTimeout(1000);
          await goTo(A);
          await p1.waitForTimeout(1500);
          const wins = [
            { name: '1920', p: p1 },
            { name: '3840', p: p2 },
          ] as const;
          for (const w of wins) {
            const s = await snap(w.p, 'Q2');
            console.log(
              `arm Q2 ${w.name} before the edit: cue ${A} records ${JSON.stringify(s.trace.records.filter((r) => r.cue === A && r.kind !== 'beatgap').map((r) => [r.kind, r.what ?? r.jobKind ?? r.why ?? '', r.key.slice(0, 14), Math.round(r.mono)]))}`,
            );
            expect(s.res.width, `the ${w.name} window's canvas`).toBe(w.name === '1920' ? 1920 : 3840);
            expect(
              s.trace.records.some((r) => r.kind === 'flip' && r.cue === A && r.key === oldPic),
              `the ${w.name} window showed the old picture before the edit`,
            ).toBe(true);
          }
          await event({ k: 'endService', at: Date.now() });
          const deck = await apiJson<{
            sections: { slides: { id: string; objects: { text?: string }[] }[] }[];
          }>(api, `presentations/${deckId}`);
          const slide = deck.sections.flatMap((x) => x.slides).find((x) => x.id === `ps${A}`)!;
          slide.objects[0]!.text = `Edited slide ${A + 1} (Q2)`;
          await apiJson(api, `presentations/${deckId}`, { put: deck });
          const k2 = await keyOf(api as unknown as SeedApi, deckId, `ps${A}`, { not: seeded[A]!.key });
          await event({ k: 'goLive', playlistId });
          for (const w of wins) await cacheReady(w.p);
          const copiedAtEdit = await Promise.all(
            wins.map(async (w) => (await bitmapCounts(w.p)).render.transferred),
          );
          const tEdit = await p1.evaluate(() => performance.timeOrigin + performance.now());
          await goTo(A);
          await p1.waitForTimeout(1500);
          for (const w of wins) {
            const se = await snap(w.p, 'Q2');
            console.log(
              `arm Q2 ${w.name}: after the edit, trace ${JSON.stringify(se.trace.records.filter((x) => x.mono > tEdit).map((x) => [x.kind, x.cue, x.key.slice(0, 14), Math.round(x.mono - tEdit)]))}; ring flips ${JSON.stringify(se.ring.records.filter((x) => x.kind === 'flip' && x.at > tEdit).map((x) => [x.what, x.cue, Math.round(x.at - tEdit)]))}`,
            );
            const early = se.trace.records.filter((x) => x.kind === 'flip' && x.mono > tEdit);
            expect(early.length, `void: the ${w.name} window did not show the edited slide`).toBeGreaterThan(
              0,
            );
            expect(
              early.filter((x) => x.key === oldPic),
              `the ${w.name} window flipped the old picture for the edited slide`,
            ).toEqual([]);
          }
          const r = await seedPicture(api as unknown as SeedApi, deckId, {
            size: 1920,
            key: k2,
            rgb: NEW_RGB,
          });
          if (!r.ok) throw new Error(`seeding the edited slide: ${r.status} ${r.message}`);
          seeded[A] = { key: k2, file: r.file };
          const newPic = `pic|${r.file}|1920`;
          for (const w of wins)
            await expect
              .poll(
                async () =>
                  (await snap(w.p, 'Q2')).trace.records.some(
                    (x) => x.kind === 'flip' && x.key === newPic && x.mono > tEdit,
                  ),
                { timeout: 15_000, message: `the ${w.name} window flips the new picture` },
              )
              .toBe(true);
          await p1.waitForTimeout(1000);
          // GateFix11: a window whose frame does not change takes no new copy of it for its hold (the idle floor still
          // redraws it every 250 ms); each copy is a bitmap the render worker hands to the main thread. On SwiftShader
          // the copies of the unchanged 3840 frame queued work this arm's screenshots and context close waited behind.
          const copied = await Promise.all(
            wins.map(async (w) => (await bitmapCounts(w.p)).render.transferred),
          );
          await p1.waitForTimeout(2000);
          for (const [i, w] of wins.entries()) {
            // The changed frames since the edit (the edited slide, its new picture) were copied.
            expect(
              copied[i]! - copiedAtEdit[i]!,
              `${w.name}: frame copies since the edit (the hold follows the screen)`,
            ).toBeGreaterThan(0);
            const n = (await bitmapCounts(w.p)).render.transferred - copied[i]!;
            console.log(`arm Q2 ${w.name}: frame copies over 2 s of an unchanged screen ${n}`);
            expect(n, `${w.name}: copies of an unchanged frame over 2 s`).toBe(0);
          }
          const snaps: Snap[] = [];
          for (const w of wins) {
            const s = await snap(w.p, 'Q2');
            snaps.push(s);
            const after = s.trace.records.filter((x) => x.kind === 'flip' && x.mono > tEdit);
            console.log(
              `arm Q2 ${w.name}: flips after the edit ${JSON.stringify(after.map((x) => [x.what, x.key.slice(0, 14), Math.round(x.mono - tEdit)]))}`,
            );
            expect(
              after.filter((x) => x.key === oldPic),
              `${w.name}: the old picture after the edit`,
            ).toEqual([]);
            expect(after.at(-1)!.key, `${w.name}: the screen ends on the new picture`).toBe(newPic);
            expect(
              s.trace.records.filter((x) => x.key.includes('|3840')).map((x) => [x.kind, x.key]),
              `${w.name}: nothing of a 3840 file`,
            ).toEqual([]);
            const box = (await w.p.locator('#out').boundingBox())!;
            const at = { x: Math.floor(box.x + 0.9 * box.width), y: Math.floor(box.y + 0.9 * box.height) };
            const rgb = PNG.firstPixel(await w.p.screenshot({ clip: { ...at, width: 1, height: 1 } }));
            const d = Math.max(
              Math.abs(rgb.r - NEW_RGB[0]),
              Math.abs(rgb.g - NEW_RGB[1]),
              Math.abs(rgb.b - NEW_RGB[2]),
            );
            console.log(
              `arm Q2 ${w.name}: pixel at 90 % ${JSON.stringify(rgb)}, the new picture's ${JSON.stringify(NEW_RGB)}`,
            );
            expect(
              d,
              `${w.name}: the new picture's colour at 90 % (${JSON.stringify(rgb)})`,
            ).toBeLessThanOrEqual(12);
          }
          // O11 last: a failure of the staleness rule above reads as that, not as a beat gap.
          gapCheck(snaps[0]!, 'arm Q2 1920', true);
          gapCheck(snaps[1]!, 'arm Q2 3840', true);
        } finally {
          await p2?.close();
          await ctx2.close();
          await endLive(p1);
        }
      },
    );

    /**
     * S7e liveSince, take-over (design/29 b1:chain item 3: due =
     * max(goReceipt, sendAt) + 150, never give up at once; S7e): an output window opened while a pictured
     * cue is live (its cache warm from a window before it in the same browser) sees the cue live without a GO. Its
     * first live send anchors the first-draw clock: no give-up of the cue within PICTURE_FIRST_DRAW_MS of that send,
     * and the cue is first flipped within HOLD_BOUND_MS of it. Then the next GO is in bound.
     */
    arm(
      'S7e liveSince: a window opened on a live pictured cue anchors its first-draw clock at its first send',
      async ({ context }) => {
        test.setTimeout(180_000);
        const A = 8;
        const warm = await liveOn(context, A - 1);
        await warm.close();
        await goTo(A);
        await new Promise((r) => setTimeout(r, 1000));
        const p = await roleWindow(context, PORT, out, { width: 1920, height: 1080 }, Q);
        try {
          await expect
            .poll(
              async () => (await snap(p, 'S7e')).ring.records.some((r) => r.kind === 'flip' && r.cue === A),
              { timeout: 15_000, message: 'the live cue is shown in the new window' },
            )
            .toBe(true);
          await p.waitForTimeout(500);
          const s = await snap(p, 'S7e');
          const sends = s.trace.records.filter((r) => r.kind === 'send' && r.cue === A && r.role === 'live');
          expect(sends.length, 'a live send of the cue').toBeGreaterThan(0);
          const sendAt = Math.min(...sends.map((r) => r.mono));
          const gus = s.trace.records.filter((r) => r.kind === 'giveup' && r.cue === A);
          const first = s.ring.records.find((r) => r.kind === 'flip' && r.cue === A)!;
          console.log(
            `S7e: first send ${JSON.stringify(sends.map((r) => [r.jobKind, Math.round(r.mono - sendAt)]))}; give-ups (ms from the send) ${JSON.stringify(gus.map((r) => [r.shown, Math.round(r.mono - sendAt)]))}; first flip ${first.what} at +${(first.at - sendAt).toFixed(1)} ms`,
          );
          expect(
            gus
              .filter((r) => r.mono < sendAt + PICTURE_FIRST_DRAW_MS)
              .map((r) => Math.round(r.mono - sendAt)),
            'a give-up of the live cue within 150 ms of its first send (liveSince)',
          ).toEqual([]);
          expect(first.at - sendAt, 'the first flip of the live cue from its first send').toBeLessThanOrEqual(
            HOLD_BOUND_MS,
          );
          await goTo(A + 1);
          await p.waitForTimeout(1500);
          const s2 = await snap(p, 'S7e');
          gapCheck(s2, 'S7e', true);
          const n = holdOf(s2, A + 1);
          expect(n.v.ok, `next GO: ${n.v.line}`).toBe(true);
        } finally {
          await endLive(p);
        }
      },
    );

    /**
     * S7f liveSince, hub restart (design/29 b1:chain item 3, a hub restart with a live cue mid-flight; section
     * 8: the same port, this is the restart arm): a pictured cue is live, the hub is killed and started again on its
     * data, and the operator's GO to a cue that was not armed lands on the restarted hub BEFORE the window is back on
     * it (its reconnect backoff has grown to seconds while the hub was down). The window then sees the new cue live
     * in the resynced state without the GO event (the trace's 'go' of the cue has no schedMs: the link's own GO at
     * its first send). Its first-draw clock is anchored at that first send: no give-up within PICTURE_FIRST_DRAW_MS
     * of it, the first flip within HOLD_BOUND_MS of it; then the next GO is in bound. If the window was back on the
     * hub before the GO (it received the event), the attempt proves nothing: it is printed and done again (at most
     * three attempts, never passed on a received GO).
     */
    arm(
      'S7f liveSince: a GO that lands while the window is off the restarted hub anchors its first-draw clock at its first send',
      async ({ context }) => {
        test.setTimeout(240_000);
        const p = await liveOn(context, 4);
        try {
          let B = 0;
          let s: Snap | undefined;
          for (const cue of [8, 11, 2]) {
            hub.kill();
            // Down long enough that the window's reconnect backoff (500 ms doubling to 5 s) is past 2 s.
            await p.waitForTimeout(8000);
            await hub.start();
            const health = async () => {
              const r = await fetch(`http://localhost:${PORT}/api/v1/health`).catch(() => undefined);
              return r?.ok ? ((await r.json()) as { mode?: string }).mode : undefined;
            };
            await expect.poll(health, { timeout: 20_000, intervals: [50] }).toBe('live');
            api = await hubApi(PORT);
            await goTo(cue);
            await expect
              .poll(
                async () =>
                  (await snap(p, 'S7f')).ring.records.some((r) => r.kind === 'flip' && r.cue === cue),
                { timeout: 30_000, message: `cue ${cue} is shown after the hub restart` },
              )
              .toBe(true);
            await p.waitForTimeout(500);
            const t = await snap(p, 'S7f');
            const received = t.trace.records.some(
              (r) => r.kind === 'go' && r.cue === cue && r.schedMs !== undefined,
            );
            console.log(
              `S7f attempt cue ${cue}: the window ${received ? 'RECEIVED the GO event (back on the hub first): again' : 'saw the cue live without its GO'}`,
            );
            if (!received) {
              B = cue;
              s = t;
              break;
            }
          }
          expect(
            B,
            'void: in three attempts the window was back on the restarted hub before the GO',
          ).not.toBe(0);
          const sends = s!.trace.records.filter((r) => r.kind === 'send' && r.cue === B && r.role === 'live');
          expect(sends.length, 'a live send of the cue').toBeGreaterThan(0);
          const sendAt = Math.min(...sends.map((r) => r.mono));
          const gus = s!.trace.records.filter((r) => r.kind === 'giveup' && r.cue === B);
          const first = s!.ring.records.find((r) => r.kind === 'flip' && r.cue === B)!;
          console.log(
            `S7f: first send ${JSON.stringify(sends.map((r) => [r.jobKind, Math.round(r.mono - sendAt)]))}; give-ups (ms from the send) ${JSON.stringify(gus.map((r) => [r.shown, Math.round(r.mono - sendAt)]))}; first flip ${first.what} at +${(first.at - sendAt).toFixed(1)} ms`,
          );
          expect(
            gus
              .filter((r) => r.mono < sendAt + PICTURE_FIRST_DRAW_MS)
              .map((r) => Math.round(r.mono - sendAt)),
            'a give-up of the live cue within 150 ms of its first send (liveSince)',
          ).toEqual([]);
          expect(first.at - sendAt, 'the first flip of the live cue from its first send').toBeLessThanOrEqual(
            HOLD_BOUND_MS,
          );
          await goTo(B + 1);
          await p.waitForTimeout(1500);
          const s2 = await snap(p, 'S7f');
          gapCheck(s2, 'S7f', true);
          const n = holdOf(s2, B + 1);
          expect(n.v.ok, `next GO: ${n.v.line}`).toBe(true);
        } finally {
          await endLive(p);
        }
      },
    );

    /**
     * S7d (plan arms list: "fallback that also errors"): a jump to a cue whose picture fails AND whose fallback draw
     * fails (test-mode hooks pictureFail '*' and fallbackFail). The stand-in is shown at +150..183.3 (Q129, Q141) and
     * stays: nothing else of the cue is flipped; the watchdog does not judge (the jobs ended, they did not hang); with
     * the hooks cleared the next GO (to a cue not armed under the hooks) is shown in bound (the link is alive). Reconstructed; what the screen shows was
     * chosen by Q131 (the stand-in, else the previous slide stays).
     */
    arm(
      'S7d: a picture that fails AND a fallback that fails leave the stand-in on screen; the next GO is shown',
      async ({ context }) => {
        test.setTimeout(180_000);
        const A = 9;
        // The next GO goes to a cue that was not armed while the hooks were on: the cue armed after A (A + 1) had
        // its picture fail under the hook, so it is drawn on the base path from then on (its flips carry no GO).
        const B = A + 2;
        const p = await liveOn(context, 2);
        try {
          // The link's count of failed fallback draws (O12: counted, logged, the job ended; plan row m20).
          const fbFailed = () =>
            p.evaluate(
              () =>
                (
                  ((window as unknown as OrdoWin).__ordo.state() as { pictures?: unknown }).pictures as
                    | { fallbackFailed?: number }
                    | null
                    | undefined
                )?.fallbackFailed ?? -1,
            );
          const failedBefore = await fbFailed();
          expect(failedBefore, "the link's picture counts are published").toBeGreaterThanOrEqual(0);
          await hook(p, 'pictureFail', '*', 0);
          await hook(p, 'fallbackFail', true);
          await goTo(A);
          await p.waitForTimeout(1500);
          // Plan row m20: the fallback's error is handled (the link counts it once) while the stand-in stays.
          await expect
            .poll(fbFailed, { message: 'the link handled the fallback error (counted once)', timeout: 3000 })
            .toBe(failedBefore + 1);
          await hook(p, 'pictureFail', '', 0);
          await hook(p, 'fallbackFail', false);
          await goTo(B);
          await p.waitForTimeout(1500);
          const s = await snap(p, 'S7');
          gapCheck(s, 'S7d', false);
          const gA = goOf(s, A);
          const g1 = goOf(s, B);
          console.log(
            `S7d: flips of cue ${A} ${JSON.stringify(flipsOf(s, gA).map((r) => [r.what, Math.round(r.at - gA.mono)]))}; link records ${JSON.stringify(s.trace.records.filter((r) => r.mono >= gA.mono && r.kind !== 'beatgap' && r.kind !== 'slice').map((r) => [r.kind, r.jobKind ?? r.why ?? r.what ?? '', r.role ?? '', r.cue, r.key.slice(0, 12), Math.round(r.mono - gA.mono)]))}`,
          );
          console.log(
            `S7d: ring after GO ${B}: ${JSON.stringify(s.ring.records.filter((r) => r.at >= g1.mono - 50 && r.kind !== 'stall-run').map((r) => [r.kind, r.what, r.cue, r.go, Math.round(r.at - g1.mono)]))}`,
          );
          const h = holdOf(s, A);
          const fl = flipsOf(s, h.g);
          noVerdict(s, h.g.mono);
          expect(fl[0]?.what, 'the stand-in is the first presentation').toBe('standin');
          expect(h.v.ok, h.v.line).toBe(true);
          expect(
            fl.filter((r) => r.what !== 'standin').map((r) => r.what),
            'nothing else of the cue is shown (picture and fallback failed)',
          ).toEqual([]);
          const n = holdOf(s, B);
          expect(n.v.ok, `next GO: ${n.v.line}`).toBe(true);
        } finally {
          await endLive(p);
        }
      },
    );

    /**
     * Arm I (Q115.a, Q117, Q118; ADR 0017): real decodes, NO chaos hook. Every GO is a jump to a cue nobody
     * prepared (its fallback and picture are live jobs started at the GO) while the next cue's picture is armed in the
     * background; the GOs come in pairs, the second ARM_I_PAIR_MS after the first (it lands while the first's picture
     * work runs: the Q118 form), then a 1.5 s rest. A live job that waited more than a frame while a picture job ran
     * FAILS (no allowance on this hub, Q118). pictureBlockedMs (a picture job holding a general permit during a live wait) fails too (Q117).
     * The window's first live send is skipped and printed (Q113.a); at least GOs - 1 waits must be judged.
     * The unattributed-wait bound against the off arm is printed only when the off window traced
     * waits: the base path (?picture=off) traces no job sends, so on this build it is not applied (open item).
     */
    arm(
      'arm I: no live job waits behind picture work (real decodes, jumps in pairs)',
      async ({ context }) => {
        test.setTimeout(240_000);
        /** RECONSTRUCTION: the pair spacing, inside a picture job's read and decode (20-150 ms on this hub). */
        const ARM_I_PAIR_MS = 120;
        const JUMPS = [7, 2, 9, 4, 11, 6, 13, 1, 8, 3, 10, 5, 12, 0];
        const p = await liveOn(context, 0);
        try {
          const t0 = await p.evaluate(() => performance.timeOrigin + performance.now());
          for (const [i, c] of JUMPS.entries()) {
            await goTo(c);
            await p.waitForTimeout(i % 2 === 0 ? ARM_I_PAIR_MS : 1500);
          }
          const takenAt = await p.evaluate(() => performance.timeOrigin + performance.now());
          const s = await snap(p, 'I');
          gapCheck(s, 'arm I', true);
          noVerdict(s, t0);
          const gos = s.gos.filter((g) => g.mono > t0);
          expect(
            gos.map((g) => g.cue),
            'every GO received',
          ).toEqual(JUMPS);
          const r = causalCheck(s.trace, { arm: 'arm I', takenAt, minJudged: JUMPS.length - 1 });
          const out = armIOutcome(r, { lo: o.lo, arm: 'arm I' });
          console.log([...r.lines, ...out.lines].join('\n'));
          const kinds = new Map<string, number>();
          for (const x of s.trace.records) kinds.set(x.kind, (kinds.get(x.kind) ?? 0) + 1);
          console.log(`arm I trace kinds: ${JSON.stringify([...kinds])}`);
          // Q117: the permit-wait max-vs-max, printed only. Arm I has no ?picture=off window (the base path traces no
          // job sends), so the off side prints 0 (review test-honesty-8).
          console.log(
            `${permitWaitLine(
              'arm I',
              r.checked.map((w) => w.waitMs),
              [],
            )} [off: no window, the base path traces no sends]`,
          );
          try {
            console.log(unattributedBound('arm I', [r], []).line);
          } catch (e) {
            console.log(`arm I: unattributed bound not applied: ${(e as Error).message}`);
          }
          const bal = await bitmapCheck(p, 'arm I', JUMPS.length);
          // Q130.a: on the LibreOffice hub the Q118 form within Q118_WAIT_LIMIT_MS is a stated outcome (printed above).
          expect(['pass', ...(o.lo ? ['q118'] : [])], out.lines.join('\n')).toContain(out.verdict);
          expect(bal.ok, bal.line).toBe(true);
        } finally {
          await endLive(p);
        }
      },
    );

    /** One scripted window: a fresh service at `start`, then each GO and its wait; the trace and ring read at the end. */
    /**
     * Q153: an arm's failures through the gate (reportonly.ts): blocking unless the shape is report-only (O32: J, K
     * and L at 3840 on every CPU count and hub), where a failed verdict is printed as the outcome. The verdict's lines
     * are the arm's counts (lost/GOs a window), its failures, and at 3840 main's counts (O32).
     */
    async function gateArm(
      arm: 'J' | 'K' | 'L',
      name: string,
      res: string,
      counts: string[],
      fails: string[],
    ): Promise<void> {
      const main = width4k(res) ? [mainAt3840(arm)] : [];
      await gatedWith(
        name,
        reportOnlyFor(arm, o.lo, res, { cpus: availableParallelism() }),
        async () => ({ ok: fails.length === 0, lines: [...counts, ...fails, ...main] }),
        {
          deadlineMs: 60_000,
        },
      );
    }

    async function runWindow(
      context: BrowserContext,
      arm: string,
      script: readonly { cue: number; waitMs: number }[],
      opts: { q?: string; start?: number; before?: (p: Page) => Promise<void> } = {},
    ): Promise<{ s: Snap; t0: number; takenAt: number }> {
      const traced = await chromeTraceStart(context, arm);
      try {
        const p = await liveOn(context, opts.start ?? 0, 0, opts.q ?? Q);
        try {
          if (opts.before) await opts.before(p);
          const t0 = await p.evaluate(() => performance.timeOrigin + performance.now());
          for (const x of script) {
            await goTo(x.cue);
            await p.waitForTimeout(x.waitMs);
          }
          const takenAt = await p.evaluate(() => performance.timeOrigin + performance.now());
          const s = await snap(p, arm);
          return { s, t0, takenAt };
        } finally {
          await endLive(p);
        }
      } finally {
        await chromeTraceStop(context, traced);
      }
    }

    /** A window's count for a gate verdict (O32 prints it at 3840): lost of GOs, and the lost GOs' classes. */
    function countLine(arm: string, c: Classification): string {
      const by = new Map<string, number>();
      for (const g of c.lost) by.set(g.cls, (by.get(g.cls) ?? 0) + 1);
      const kinds = [...by].map(([k, n]) => `${n} ${k}`).join(', ');
      return `${arm}: ${c.lost.length}/${c.gos.length} lost${kinds ? ` (${kinds})` : ''}`;
    }

    /** Every GO of a window classed (Q109.a strict) by its GO number, with the give-ups of the trace. */
    function classify(arm: string, w: { s: Snap; t0: number; takenAt: number }): Classification {
      return classifyLost({
        arm,
        gos: goMarks(w.s, w.t0),
        ring: w.s.ring,
        takenAt: w.takenAt,
        giveups: giveupMarks(w.s.trace),
      });
    }

    /**
     * Q119 rank on the asset side, read from the trace: after a GO with live work, no ARMED job of a later cue starts
     * before the GO's first live job started (rank R0/R1 ahead of R2; an older GO's in-flight job is not counted).
     */
    function rankOrder(s: Snap, since: number): string[] {
      const bad: string[] = [];
      for (const g of s.gos.filter((x) => x.mono > since)) {
        const next = s.gos.find((x) => x.mono > g.mono)?.mono ?? Number.POSITIVE_INFINITY;
        const sends = s.trace.records.filter((r) => r.kind === 'send' && r.go === g.go);
        const liveIds = new Set(sends.filter((r) => r.role === 'live').map((r) => `${r.key}#${r.job}`));
        const armedIds = new Set(sends.filter((r) => r.role === 'armed').map((r) => `${r.key}#${r.job}`));
        if (!liveIds.size || !armedIds.size) continue;
        const starts = s.trace.records.filter(
          (r) => r.kind === 'jobstart' && r.mono >= g.mono && r.mono < next,
        );
        const firstLive = starts.find((r) => liveIds.has(`${r.key}#${r.job}`));
        const armedFirst = starts.find(
          (r) => armedIds.has(`${r.key}#${r.job}`) && (!firstLive || r.mono < firstLive.mono),
        );
        if (armedFirst)
          bad.push(
            `GO ${g.go} cue ${g.cue}: armed ${armedFirst.jobKind} ${armedFirst.key.slice(0, 16)} started +${(armedFirst.mono - g.mono).toFixed(1)} ms` +
              `, before the first live job${firstLive ? ` (+${(firstLive.mono - g.mono).toFixed(1)} ms)` : ' (none started)'}`,
          );
      }
      return bad;
    }

    /**
     * The window's hub clock as its GOs saw it, printed (GateFix2): each GO's scheduled wait (`schedMs`, how far the
     * GO's hub time was ahead of this window's hub clock) and the clock's round trip. Hub and window share one PC, so
     * a window whose clock is right waits about 0; gate epoch 2 saw 15-22 ms with rttMs 0 (a late-read welcome).
     */
    function clockLine(arm: string, s: Snap): string {
      const gos = s.trace.records.filter((r) => r.kind === 'go');
      const sched = gos.map((r) => r.schedMs ?? 0);
      const rtt = [...new Set(gos.map((r) => r.rttMs ?? 0))];
      return `${arm}: clock schedMs max ${Math.max(0, ...sched).toFixed(1)} p50 ${quantile(sched, 0.5).toFixed(1)} over ${gos.length} GOs, rttMs ${rtt.join('/')}`;
    }

    /** p50/p95 of the worker's job run times by kind, printed (arm L prints the fallback and picture cost). */
    function costLine(arm: string, s: Snap): string {
      const c = jobCosts(s.trace);
      return `${arm} job costs (ms, p50/p95/n): ${[...c]
        .map(
          ([k, xs]) => `${k} ${quantile(xs, 0.5).toFixed(1)}/${quantile(xs, 0.95).toFixed(1)}/${xs.length}`,
        )
        .join(', ')}`;
    }

    /**
     * Arm L (rapid GOs; plan Track E, Q109.a, Q112.a, Q116.a): three windows of Next through every cue at
     * L_GAP_MS, then a slow tail, with pictures and with `?picture=off` (sequential windows). Blocking on the pictures
     * side: no lost GO (late, unseen or stale; superseded only by the strict rule), every frame drawn, the burst's
     * last GO shown in bound, the S1 residue (GOs the pictures side never drew that the off side drew) at most
     * L_RESIDUE_MAX a window, no more GOs passing only by a lag/timer subtraction than off + 2, and (O22) every GO
     * shown only by its stand-in replaced by its full slide within STANDIN_REPLACE_MS while its cue is live (the
     * stand-in-only count printed against off). Printed: the fallback and picture costs, give-up lateness, stand-ins.
     * O37 (Q164): in the hooked window the 183.3 ms stand-in hold blocks on 4 CPUs only; on fewer (2 pinned) a GO lost
     * only by that hold is report-only and every stand-in hold is printed against the bound (reportonly.ts).
     */
    for (const res of ['1920x1080', RES_4K])
      nightlyAt(res)(
        `arm L${res === RES_4K ? ' 3840' : ''}: rapid GOs: none lost, the residue against ?picture=off bounded`,
        async ({ context }) => {
          test.setTimeout(600_000);
          const q = qAt(res);
          const name = `arm L${res === RES_4K ? ' 3840' : ''}`;
          /**
           * RECONSTRUCTION: Next every 170 ms (the plan's 150-200 ms), three windows. The tail is STANDIN_REPLACE_MS +
           * 500 ms (was 1.5 s) so the burst's last GO is live long enough for O22's stand-in rule to judge it.
           */
          const L_GAP_MS = 170;
          const L_WINDOWS = 3;
          /** RECONSTRUCTION: GOs undrawn with pictures that the off side drew, per window. */
          const L_RESIDUE_MAX = 2;
          /**
           * The hooked window's fallback delay: below the watchdog's hung limit (JOB_HARD_LIMIT_MS 400), as S7b's 300 ms,
           * and long enough that a 170 ms GO's give-up comes first (its stand-in is shown).
           */
          const L_FALLBACK_DELAY_MS = 250;
          const script = Array.from({ length: SLIDES - 1 }, (_, i) => ({
            cue: i + 1,
            waitMs: i === SLIDES - 2 ? STANDIN_REPLACE_MS + 500 : L_GAP_MS,
          }));
          const failures: string[] = [];
          const counts: string[] = [];
          for (let w = 0; w < L_WINDOWS; w++) {
            const on = await runWindow(context, 'L', script, { q });
            const off = await runWindow(context, 'L', script, { q: `${q}&picture=off` });
            noVerdict(on.s, on.t0);
            gapCheck(on.s, `arm L window ${w}`, true);
            const c = classify(`${name} w${w} pictures`, on);
            const co = classify(`${name} w${w} off`, off);
            assertAllDrawn(c, `${name} w${w}`);
            const resid = s1Residue(`${name} w${w}`, c, co, { max: L_RESIDUE_MAX });
            const ex = excusedVerdict(`${name} w${w}`, c, co);
            const si = standInFlips(on.s.ring, { arm: 'L' });
            // O22: a GO shown only by its stand-in has its full slide within STANDIN_REPLACE_MS while its cue is live.
            const rep = standInReplaced(`${name} w${w}`, c, co, STANDIN_REPLACE_MS, on.takenAt);
            console.log(
              [
                ...c.lines,
                ...co.lines,
                resid.line,
                ex.line,
                rep.line,
                `${name} w${w}: ${si.length} stand-ins (${si.filter((x) => x.replacedAt !== undefined).length} replaced)`,
                costLine(`${name} w${w}`, on.s),
                `${name} w${w}: give-up lateness max ${Math.max(0, ...giveupMarks(on.s.trace).map((g) => g.lateness)).toFixed(1)} ms`,
              ].join('\n'),
            );
            counts.push(`${countLine(`${name} w${w} pictures`, c)}, off ${co.lost.length}/${co.gos.length}`);
            if (c.lost.length) failures.push(`w${w}: ${c.lost.length} lost GOs`);
            const last = c.gos.at(-1)!;
            if (last.cls !== 'ok') failures.push(`w${w}: the burst's last GO is ${last.cls}`);
            if (!resid.ok) failures.push(`w${w}: ${resid.line}`);
            if (!ex.ok) failures.push(`w${w}: ${ex.line}`);
            failures.push(...rep.failures);
            expect(c.gos.length, `w${w}: every GO received`).toBe(script.length);
          }
          // O22 reached (review test-honesty-4): a window of rapid jumps with slow pictures and fallbacks, so the GOs
          // show their stand-ins; each must be replaced by its full slide within STANDIN_REPLACE_MS while its cue is live (the last
          // GO, live for the tail), and none is lost. The S1 residue is the unhooked windows' rule.
          {
            const slow = async (p: Page) => {
              await hook(p, 'pictureDelay', JK_DECODE_MS, 'decode');
              await hook(p, 'fallbackDelay', L_FALLBACK_DELAY_MS);
            };
            // Every GO a jump of two (its cue was never the armed one), so no picture is prepared before its GO.
            const jumps = [2, 4, 6, 8, 10, 12, 1, 3, 5, 7, 9, 11, 13].map((cue, i, a) => ({
              cue,
              waitMs: i === a.length - 1 ? STANDIN_REPLACE_MS + 500 : L_GAP_MS,
            }));
            const on = await runWindow(context, 'L', jumps, { q, before: slow });
            const off = await runWindow(context, 'L', jumps, { q: `${q}&picture=off` });
            noVerdict(on.s, on.t0);
            const c = classify(`${name} hook pictures`, on);
            const co = classify(`${name} hook off`, off);
            assertAllDrawn(c, `${name} hook`);
            const rep = standInReplaced(`${name} hook`, c, co, STANDIN_REPLACE_MS, on.takenAt);
            const si = standInFlips(on.s.ring, { arm: 'L' });
            // O37 (Q164): the 183.3 ms stand-in hold blocks on 4 CPUs only; below, a GO lost only by it is printed.
            const holds = hookedStandinHolds(`${name} hook`, c.gos, availableParallelism(), HOLD_BOUND_MS);
            console.log(
              [
                ...c.lines,
                ...holds.lines,
                rep.line,
                `${name} hook: ${si.length} stand-ins (${si.filter((x) => x.replacedAt !== undefined).length} replaced)`,
                clockLine(`${name} hook`, on.s),
              ].join('\n'),
            );
            counts.push(`${countLine(`${name} hook pictures`, c)}, off ${co.lost.length}/${co.gos.length}`);
            const hookLost = holds.blocking.length
              ? `hook: ${holds.blocking.length} lost GOs${holds.reported.length ? ` (+${holds.reported.length} report-only, O37)` : ''}`
              : null;
            if (hookLost) failures.push(hookLost);
            failures.push(...rep.failures);
            expect(si.length, 'void: the hooked window showed no stand-in (O22 not reached)').toBeGreaterThan(
              0,
            );
          }
          await gateArm('L', name, res, counts, failures);
        },
      );

    /**
     * J/K's late-picture hook: each picture decode starts this long late (a slow decode; a cancel meanwhile drops it).
     * Below the watchdog's hung limit (JOB_HARD_LIMIT_MS 400). The 'deliver' stage (a finished picture held before the
     * renderer) was tried first and is NOT used: at 400 ms a GO that reranked the held picture live saw no progress
     * and the watchdog judged it HUNG (arm K, 18:58Z); at 300 ms two of 30 GOs of arm J to a cue whose armed picture was
     * held flipped the picture at +320 and +343 ms with no stand-in, and arm K's held picture never reported (no
     * 'held' or 'gone') and was judged HUNG 411 ms after the GO (19:05Z). At 'decode' 300 ms arm K's live picture
     * waited for the picture slot behind a cancelled picture's delayed decode (300 ms) and then its own (300 ms), with
     * no progress, and was judged HUNG 448 ms after its GO (19:09Z): two hook delays in a row are 600 ms of no work.
     * 150 ms (two in a row stay under 400) still holds every picture past the 150 ms first-draw wait, as the
     * two runs above show.
     */
    const JK_DECODE_MS = 150;

    /** J/K: a script judged GO by GO (lost 0, superseded 0: the spacing is above 150 ms + 2 frames), rank order. */
    function judgeScripted(
      arm: string,
      w: { s: Snap; t0: number; takenAt: number },
      hooked: boolean,
    ): { count: string; fails: string[] } {
      noVerdict(w.s, w.t0);
      gapCheck(w.s, arm, !hooked);
      const c = classify(arm, w);
      // ARMS_DUMP: the whole snap of a run with a lost GO too (F13), as verdictContext does for a verdict.
      if (c.lost.length && process.env.ARMS_DUMP)
        writeFileSync(
          `${process.env.ARMS_DUMP}.${arm.replace(/\W+/g, '-')}.json`,
          JSON.stringify({ t0: w.t0, trace: w.s.trace.records, ring: w.s.ring.records }),
        );
      assertAllDrawn(c, arm);
      const rank = rankOrder(w.s, w.t0);
      const si = standInFlips(w.s.ring, { arm });
      console.log(
        [
          ...c.lines,
          `${arm}: ${si.length} stand-ins (${si.filter((x) => x.replacedAt !== undefined).length} replaced), rank order ${rank.length ? 'FAIL' : 'ok'}`,
          ...rank.map((x) => `  ${x}`),
          costLine(arm, w.s),
        ].join('\n'),
      );
      const out: string[] = [];
      if (c.lost.length) out.push(`${arm}: ${c.lost.length} lost GOs`);
      if (c.superseded.length) out.push(`${arm}: ${c.superseded.length} superseded GOs at this spacing`);
      // A GO followed by STANDIN_REPLACE_MS or more of quiet must not end on its stand-in.
      for (const g of c.standin)
        if (g.successorAt - g.at >= STANDIN_REPLACE_MS)
          out.push(`${arm}: GO ${g.index} cue ${g.cue} ended on its stand-in`);
      out.push(...rank.map((x) => `${arm}: rank ${x}`));
      return { count: countLine(arm, c), fails: out };
    }

    /**
     * O58 (Q178): J/K's forced stand-in window holds every fallback draw back this long (test-mode `fallbackDelay`,
     * which reports progress each slice, so the watchdog never judges it HUNG; under the 400 ms hung limit as S7b),
     * on top of the hooked window's late pictures (JK_DECODE_MS). Neither the fallback (held to +300) nor the picture
     * (held to +150, then decoded) can then flip before the 150 ms give-up, so every GO runs the stand-in path that
     * GateFix10 changed (the GO's live stand-in shown at the give-up). RECONSTRUCTION of the value: above the give-up
     * (150) plus the hold bound's slack (183.3), below the hung limit.
     */
    const FORCED_FALLBACK_MS = 300;

    /**
     * O58: the forced window's picture hold ('decode'). JK_DECODE_MS (150) equals the give-up, so a picture in the
     * worker's decode cache (a revisit) was held at about +152 and the give-up flipped it, not the stand-in (Answers19,
     * arm J GO 28 cue 10, picture at +168.5 ms). 200 puts every picture after the give-up's stand-in flip; two holds in
     * a row (a cancelled picture's, then the live one's) stay at the hung limit (400) and the held fallback reports
     * progress meanwhile. RECONSTRUCTION of the value.
     */
    const FORCED_PICTURE_MS = 200;

    /** O58: the forced stand-in window's hooks (pictures held FORCED_PICTURE_MS and the held fallback). */
    async function forcedHooks(p: Page): Promise<void> {
      await hook(p, 'pictureDelay', FORCED_PICTURE_MS, 'decode');
      await hook(p, 'fallbackDelay', FORCED_FALLBACK_MS);
    }

    /**
     * O58: the forced stand-in window judged as the hooked one (the same 183.3 ms bound, none lost, none superseded,
     * a stand-in never the end state, the rank) and, as part of the window, a check that the stand-in path ran on
     * every GO (each GO's first flip is its stand-in: `standInPathMisses`). `heldFirst` (arm K): a GO that showed
     * content the renderer held at the GO before its give-up fired needed no stand-in (K's revisits and +1 steps,
     * which no hook reaches) and is counted apart; arm J allows none.
     */
    function judgeForced(
      arm: string,
      w: { s: Snap; t0: number; takenAt: number },
      heldFirst: boolean,
    ): { count: string; fails: string[] } {
      const j = judgeScripted(arm, w, true);
      const gos = goMarks(w.s, w.t0);
      const gu = new Map<number, number>();
      for (const r of giveupMarks(w.s.trace))
        if (r.gen !== undefined && !gu.has(r.gen)) gu.set(r.gen, r.mono);
      const fbSent = new Set(
        w.s.trace.records
          .filter((r) => r.kind === 'send' && r.role === 'live' && r.jobKind === 'fallback')
          .map((r) => r.go),
      );
      const r = standInPathMisses(
        arm,
        classify(arm, w),
        heldFirst
          ? { giveupAt: (i) => gu.get(gos[i]!.gen), fallbackSent: (i) => fbSent.has(gos[i]!.gen) }
          : undefined,
      );
      console.log(
        `${arm}: stand-in path on ${gos.length - r.heldFirst - r.misses.length} of ${gos.length} GOs, held content first ${r.heldFirst}${heldFirst ? '' : ' (none allowed)'}`,
      );
      for (const m of r.misses) console.log(m);
      return { count: j.count, fails: [...j.fails, ...r.misses] };
    }

    /**
     * Arm J (RECONSTRUCTION: "random" of the recorded "rapid, random, revisit and jump GO tests (J, K, L)", design/29 section 1.13):
     * 30 GOs in a seeded random order at 400-1500 ms, without and with the late-picture hook (deliver 400 ms: the
     * fallback and stand-in paths run), then (O58) a forced stand-in window: the same script with the late pictures
     * and every fallback draw held back (`forcedHooks`), so every GO runs the stand-in path, checked GO by GO.
     * Blocking: no lost GO, none superseded at this spacing, a stand-in never the end state of a GO followed by 2 s of
     * quiet, and the Q119 rank on the asset side (no armed job of a later cue starts before a GO's first live job);
     * in the forced window also a stand-in first on every GO. O82 (Q197): last, the same script with `?picture=off`
     * (test mode, the base path), judged by the plain window's rules, its count printed as `arm J off: n/30 lost`.
     */
    for (const res of ['1920x1080', RES_4K])
      nightlyAt(res)(
        `arm J${res === RES_4K ? ' 3840' : ''}: random-order GOs: none lost, never stale, live jobs first`,
        async ({ context }) => {
          test.setTimeout(600_000);
          const q = qAt(res);
          const name = `arm J${res === RES_4K ? ' 3840' : ''}`;
          const SEED = Number(process.env.ARM_J_SEED ?? 20261204);
          const r = rng(SEED);
          const script: { cue: number; waitMs: number }[] = [];
          let prev = 0;
          for (let i = 0; i < 30; i++) {
            let cue = Math.floor(r() * SLIDES);
            if (cue === prev) cue = (cue + 1) % SLIDES;
            prev = cue;
            script.push({ cue, waitMs: i === 29 ? 2500 : 400 + Math.floor(r() * 1100) });
          }
          console.log(`arm J seed ${SEED}: ${script.map((x) => `${x.cue}/${x.waitMs}`).join(' ')}`);
          const plain = judgeScripted(name, await runWindow(context, 'J', script, { q }), false);
          const hooked = judgeScripted(
            `${name} hook`,
            await runWindow(context, 'J', script, {
              q,
              before: (p) => hook(p, 'pictureDelay', JK_DECODE_MS, 'decode'),
            }),
            true,
          );
          const forced = judgeForced(
            `${name} forced`,
            await runWindow(context, 'J', script, { q, before: forcedHooks }),
            false,
          );
          // O82 (Q197): the same script on the base path (?picture=off, test mode), after the pictures-on windows,
          // judged by the plain window's rules; its count is a gate line (tier 5's JK item needs it printed).
          const off = judgeScripted(
            `${name} off`,
            await runWindow(context, 'J', script, { q: `${q}&picture=off` }),
            false,
          );
          await gateArm(
            'J',
            name,
            res,
            [plain.count, hooked.count, forced.count, off.count],
            [...plain.fails, ...hooked.fails, ...forced.fails, ...off.fails],
          );
        },
      );

    /**
     * Arm K (RECONSTRUCTION, as J): revisits (A, B, A, B: a late result of the first visit must never serve the
     * second, gen matching) and jumps of +5/-7 to unprepared cues, without and with the late-picture hook, then
     * (O58) the forced stand-in window as J's, where a GO that shows content held at the GO before its give-up (the
     * revisits and +1 steps) needs no stand-in; every other GO shows it. O82 (Q197): last, a `?picture=off` window as
     * J's (`arm K off: n/25 lost`).
     */
    for (const res of ['1920x1080', RES_4K])
      nightlyAt(res)(
        `arm K${res === RES_4K ? ' 3840' : ''}: revisits and jumps: none lost, a first visit never serves a revisit`,
        async ({ context }) => {
          test.setTimeout(600_000);
          const q = qAt(res);
          const name = `arm K${res === RES_4K ? ' 3840' : ''}`;
          const cues = [3, 4, 3, 4, 9, 2, 7, 0, 5, 6, 5, 6, 11, 4, 9, 2, 7, 8, 7, 8, 13, 6, 11, 4, 9];
          const script = cues.map((cue, i) => ({
            cue,
            waitMs: i === cues.length - 1 ? 2500 : i % 4 < 2 ? 450 : 900,
          }));
          const plain = judgeScripted(name, await runWindow(context, 'K', script, { q }), false);
          const hooked = judgeScripted(
            `${name} hook`,
            await runWindow(context, 'K', script, {
              q,
              before: (p) => hook(p, 'pictureDelay', JK_DECODE_MS, 'decode'),
            }),
            true,
          );
          const forced = judgeForced(
            `${name} forced`,
            await runWindow(context, 'K', script, { q, before: forcedHooks }),
            true,
          );
          // O82 (Q197): the same script on the base path (?picture=off, test mode), after the pictures-on windows,
          // judged by the plain window's rules; its count is a gate line (tier 5's JK item needs it printed).
          const off = judgeScripted(
            `${name} off`,
            await runWindow(context, 'K', script, { q: `${q}&picture=off` }),
            false,
          );
          await gateArm(
            'K',
            name,
            res,
            [plain.count, hooked.count, forced.count, off.count],
            [...plain.fails, ...hooked.fails, ...forced.fails, ...off.fails],
          );
        },
      );

    /**
     * Arm Q (Q110.c/Q106, plan 1.1): a 3840 window (`?res=3840x2160`) shows the 1920 picture UPSCALED to fill it: the
     * hub lists only 1920 rows (owner 4K-uploads answer), the link sends and the screen holds `pic|<file>|1920`, nothing
     * of a 3840 file, and the picture's own colour is on the screen at 90 % of the canvas width and height (a 1920
     * bitmap drawn 1:1 would leave that corner to the background). RECONSTRUCTION of the pixel rule.
     */
    arm3840(
      'arm Q: a 3840 window shows the 1920 picture upscaled to the whole canvas',
      async ({ context }) => {
        test.setTimeout(180_000);
        const C = 5;
        // From the cue before: the picture is armed, so it is the first flip (a jump showed the fallback first and, once,
        // the picture evicted on arrival, held and gone in one turn, 19:31Z: the cue stayed on its fallback).
        const p = await liveOn(context, C - 1, 0, 'test=1&renderer=2d&res=3840x2160');
        try {
          await goTo(C);
          await p.waitForTimeout(1500);
          const s = await snap(p, 'Q');
          console.log(
            `arm Q: watchdog records of the window (ms from the GO) ${JSON.stringify(s.trace.records.filter((r) => r.kind === 'stall' || r.kind === 'respawn' || r.kind === 'beatgap').map((r) => [r.kind, r.why ?? '', r.gen, r.fresh ?? '', r.gapMs ?? '', Math.round(r.mono - goOf(s, C).mono)]))}`,
          );
          const g = goOf(s, C);
          noVerdict(s, g.mono);
          expect(s.res, 'the canvas is 3840x2160').toEqual({ width: 3840, height: 2160 });
          const pic = `pic|${seeded[C]!.file}|1920`;
          const fl = flipsOf(s, g);
          const shown = s.trace.records.filter((r) => r.kind === 'flip' && r.cue === C && r.mono >= g.mono);
          console.log(
            `arm Q: hold ${holdOf(s, C).v.line}; records ${JSON.stringify(s.trace.records.filter((r) => r.mono >= g.mono && r.mono < g.mono + 400 && r.kind !== 'beatgap').map((r) => [r.kind, r.jobKind ?? r.why ?? r.what ?? '', r.role ?? '', r.cue, r.key.slice(0, 14), Math.round(r.mono - g.mono)]))}`,
          );
          console.log(
            `arm Q: flips ${JSON.stringify(fl.map((r) => [r.what, Math.round(r.at - g.mono)]))}, link flips ${JSON.stringify(shown.map((r) => [r.what, r.key.slice(0, 12)]))}`,
          );
          expect(
            shown.some((r) => r.key === pic),
            'the 1920 picture flipped',
          ).toBe(true);
          expect(
            s.trace.records.filter((r) => r.key.includes('|3840')).map((r) => [r.kind, r.key]),
            'nothing of a 3840 file',
          ).toEqual([]);
          const box = (await p.locator('#out').boundingBox())!;
          const at = { x: Math.floor(box.x + 0.9 * box.width), y: Math.floor(box.y + 0.9 * box.height) };
          const rgb = PNG.firstPixel(await p.screenshot({ clip: { ...at, width: 1, height: 1 } }));
          const want = [(C * 53) % 200, 90, 150];
          const d = Math.max(
            Math.abs(rgb.r - want[0]!),
            Math.abs(rgb.g - want[1]!),
            Math.abs(rgb.b - want[2]!),
          );
          console.log(
            `arm Q: pixel at 90 % ${JSON.stringify(rgb)}, the picture's ${JSON.stringify(want)}, distance ${d}`,
          );
          expect(
            d,
            `the picture's colour at 90 % of the canvas (${JSON.stringify(rgb)})`,
          ).toBeLessThanOrEqual(12);
          // O11 last: a failure of the scale rule above reads as that, not as a beat gap.
          gapCheck(s, 'arm Q', true);
        } finally {
          await endLive(p);
        }
      },
    );

    /**
     * Arm N (the long window; plan Track E, Q114; it wrapped its ring in round 8 and hung an hour at 3840 in round 7):
     * 222 GOs at N_GAP_MS through the deck again and again, the summed PSS of every Chromium process sampled every
     * 10 s (memsample.ts: never the page heap; bitmaps live in workers and the GPU process). Blocking at 1080 on both
     * hubs: the flip ring and the link trace dropped nothing and kept at least half their capacity free, no GO lost,
     * memory inside N_CEILING_BYTES and not growing past N_GROWTH (late third median over early third median), and
     * the sampling finished before its deadline. The judging runs under `gatedWith` with a deadline (a hang fails).
     * At 3840 the memory gate blocks at O34's 950 MB on every hub and CPU count; the lost GOs (the timing) are
     * report-only there (O32) and printed against main's.
     */
    for (const res of ['1920x1080', RES_4K])
      nightlyAt(res)(
        `arm N${res === RES_4K ? ' 3840' : ''}: 222 GOs: no ring wrapped, none lost, memory bounded`,
        async ({ context, browser }) => {
          test.setTimeout(900_000);
          const name = `arm N${res === RES_4K ? ' 3840' : ''}`;
          const N_GOS = 222;
          const N_GAP_MS = 1500;
          /**
           * The ceiling (memsample.ts: the arm names its bounds) is picture-contract.ts's `memoryCeilingMb`: Q114's
           * MEMORY_CEILING_1080_MB (680, unchanged) at 1080 and O34's MEMORY_CEILING_3840_MB (950) at 3840. The growth
           * ratio 1.15 (late/early medians of the first runs: 449.6/445.4, 458.7/449.2 MB).
           */
          const [w, h] = res.split('x').map(Number) as [number, number];
          const N_CEILING_BYTES = memoryCeilingMb(w, h) * 1024 * 1024;
          const N_GROWTH = 1.15;
          const p = await liveOn(context, 0, 0, qAt(res));
          try {
            const read = procPssReader(browser);
            const t0 = await p.evaluate(() => performance.timeOrigin + performance.now());
            const sampling = sampleMemory(read, { count: 36, everyMs: 10_000, deadlineMs: 400_000 });
            for (let i = 1; i <= N_GOS; i++) {
              await goTo(i % SLIDES);
              await p.waitForTimeout(N_GAP_MS);
            }
            const samples = await sampling;
            const takenAt = await p.evaluate(() => performance.timeOrigin + performance.now());
            let c: Classification | undefined;
            // Blocking at every size and hub (O34 at 3840): every GO received and drawn, the bitmaps balanced, the
            // rings at most half full, and the memory inside the ceiling and its growth ratio.
            await gatedWith(
              `${name} memory`,
              null,
              async () => {
                const s = await snap(p, 'N');
                noVerdict(s, t0);
                gapCheck(s, 'arm N', true);
                if (MOVING) console.log(pictureTurns(s, name));
                c = classify(name, { s, t0, takenAt });
                assertAllDrawn(c, name);
                const mem = memBounds(samples, {
                  arm: name,
                  warmup: 3,
                  ceilingBytes: N_CEILING_BYTES,
                  growthRatio: N_GROWTH,
                });
                const head = (x: { records: unknown[]; capacity: number }) =>
                  x.records.length * 2 <= x.capacity;
                const bal = await bitmapCheck(p, name, N_GOS);
                // C2 track M: the asset worker's memory detail (test mode; a report line, judged by nothing).
                if (MOVING)
                  console.log(
                    `${name}: asset detail ${JSON.stringify((await bitmapCounts(p)).asset.detail ?? null)}`,
                  );
                const lines = [
                  ...c.lines,
                  countLine(name, c),
                  mem.line,
                  bal.line,
                  `${name}: memory samples (MB) ${samples.samples.map((x) => (x.bytes / 1048576).toFixed(0)).join(' ')}`,
                  `${name}: flip ring ${s.ring.records.length} of ${s.ring.capacity}, link trace ${s.trace.records.length} of ${s.trace.capacity}`,
                ];
                return {
                  ok: c.gos.length === N_GOS && mem.ok && bal.ok && head(s.ring) && head(s.trace),
                  lines,
                };
              },
              { deadlineMs: 120_000 },
            );
            // The lateness: blocking at 1080, report-only at 3840 (O32), printed against main's at 3840.
            const lost = c!;
            await gatedWith(
              `${name} timing`,
              reportOnlyFor('N', o.lo, res, { cpus: availableParallelism() }),
              async () => ({
                ok: lost.lost.length === 0,
                lines: [countLine(name, lost), ...(width4k(res) ? [mainAt3840('N')] : [])],
              }),
              { deadlineMs: 10_000 },
            );
          } finally {
            await endLive(p);
          }
        },
      );

    if (!o.lo)
      /**
       * Arm M (restarts; "defined only on the no-LO hub"): the render worker terminated, the asset worker terminated,
       * the page reloaded, each with a pictured cue live. After each the live cue is on the screen again (a flip of it
       * in the ring read after the restart) and the next GO is shown in bound; nothing of an older cue is flipped.
       */
      nightly(
        'arm M: after a render or asset worker restart and a reload the live cue is shown again and the next GO is in bound',
        async ({ context }) => {
          test.setTimeout(300_000);
          const p = await liveOn(context, 3);
          try {
            const lines: string[] = [];
            let cue = 3;
            for (const what of ['render', 'asset', 'reload'] as const) {
              const gens = async () =>
                p
                  .evaluate(() =>
                    (window as unknown as OrdoWin).__ordo
                      .state()
                      .workers.map((w) => `${w.name}:${w.generation}/${w.restarts}`)
                      .join(' '),
                  )
                  .catch(() => '?');
              const g0 = await gens();
              // GateFix18 (D4 on the new renderer, ef16): the link trace's seq before the kill bounds what follows it.
              const seq0 = what === 'render' ? (await linkTrace(p)).seq : 0;
              const t0 = Date.now();
              if (what === 'reload') {
                await p.reload();
                await cacheReady(p);
              } else await hook(p, 'killWorker', what);
              // The Supervisor restarts a worker that stopped beating (about 5 s); the live cue is on the screen
              // again (the screen's own cue mark: a restarted renderer's new ring may hold no flip of a cue it redraws).
              if (what !== 'reload')
                await expect.poll(gens, { timeout: 20_000, message: `${what}: restarted` }).not.toBe(g0);
              const t1 = await p.evaluate(() => performance.now());
              try {
                await expect
                  .poll(() => heldCue(p), { timeout: 20_000, message: `${what}: the live cue again` })
                  .toBe(cue);
              } catch (err) {
                // What the link did after the restart (its trace), before failing.
                const s = await p
                  .evaluate(() =>
                    (
                      window as unknown as { __ordo: { trace: () => Promise<LinkTraceSnapshot> } }
                    ).__ordo.trace(),
                  )
                  .then((trace) => ({ trace }))
                  .catch((e: Error) => {
                    console.log(`arm M ${what}: no trace (${e.message})`);
                    return undefined;
                  });
                const st = await p
                  .evaluate(() => {
                    const x = (window as unknown as OrdoWin).__ordo.state() as unknown as Record<
                      string,
                      unknown
                    >;
                    return JSON.stringify({
                      held: x.held,
                      keys: x.keys,
                      inflight: x.inflight,
                      errors: x.errors,
                    });
                  })
                  .catch(() => '?');
                console.log(`arm M ${what}: state ${st.slice(0, 1500)}`);
                console.log(
                  `arm M ${what}: link records since the restart ${JSON.stringify(s?.trace.records.filter((r) => r.mono >= t1 - 6000 && r.kind !== 'beatgap' && r.kind !== 'slice').map((r) => [r.kind, r.jobKind ?? r.what ?? r.why ?? '', r.role ?? '', r.cue, r.key.slice(0, 14), Math.round(r.mono - t1)]))}`,
                );
                throw err;
              }
              lines.push(
                `arm M ${what}: workers ${g0} -> ${await gens()}; the live cue ${cue} shown again within ${Date.now() - t0} ms`,
              );
              if (what === 'render') {
                // GateFix18 (D4 on the new renderer; O84 made the stack keep the live cue too, so the screen alone
                // no longer shows this): after the render restart the next cue is armed only after the live cue's
                // flip there is acked. The link's first arm after the kill comes after an acked flip of the live cue.
                const since = async () =>
                  (await linkTrace(p)).records.filter(
                    (r) => r.seq >= seq0 && (r.kind === 'arm' || r.kind === 'flip'),
                  );
                await expect
                  .poll(async () => (await since()).some((r) => r.kind === 'arm'), {
                    timeout: 10_000,
                    message: 'render: the next cue armed again',
                  })
                  .toBe(true);
                const rs = await since();
                const firstArm = rs.find((r) => r.kind === 'arm')!;
                const acked = rs.filter(
                  (r) => r.kind === 'flip' && r.cue === cue && (r.flipSeq ?? 0) > 0 && r.seq < firstArm.seq,
                );
                lines.push(
                  `arm M render: first arm (cue ${firstArm.cue}) after ${acked.length} acked flip(s) of the live cue ${cue}`,
                );
                expect(
                  acked.length,
                  `render: the next cue ${firstArm.cue} armed before the live cue ${cue}'s flip was acked on the new renderer (D4): ${JSON.stringify(rs.slice(0, 12).map((r) => [r.kind, r.cue, r.flipSeq ?? '', r.seq - seq0]))}`,
                ).toBeGreaterThan(0);
              }
              cue++;
              await goTo(cue);
              await p.waitForTimeout(1500);
              const s = await snap(p, 'M');
              let h: ReturnType<typeof holdOf>;
              try {
                h = holdOf(s, cue);
              } catch (err) {
                // Answers13: which worker restarted since, and why (an empty ring is a new render worker's).
                const why = await p
                  .evaluate(() =>
                    JSON.stringify(
                      (window as unknown as OrdoWin).__ordo
                        .state()
                        .workers.map((w) => [w.name, w.generation, w.restarts, w.lastReason ?? '']),
                    ),
                  )
                  .catch(() => '?');
                console.log(`arm M ${what}: workers at the snap ${why}; ring seq ${s.ring.seq}`);
                throw err;
              }
              lines.push(`arm M ${what}: next GO cue ${cue}: ${h.f.what} ${h.v.line}`);
              expect(h.v.ok, `${what}: ${h.v.line}`).toBe(true);
              const others = s.ring.records
                .filter((r) => r.kind === 'flip' && r.at > h.g.mono && r.cue !== cue)
                .map((r) => r.cue);
              // GateFix3: a failure carries its own evidence.
              if (others.length) console.log(aroundGo(s, h.g, `arm M ${what}`));
              expect(others, `${what}: a flip of another cue after the GO`).toEqual([]);
            }
            console.log(lines.join('\n'));
          } finally {
            await endLive(p);
          }
        },
      );

    /** One arm E side window: Next through the deck at E_GAP_MS; per GO its first flip's delay (null: never drawn). */
    async function eWindow(
      context: BrowserContext,
      q: string,
    ): Promise<{ w: EWindow; first: number | null }> {
      const E_GAP_MS = 1500;
      const script = Array.from({ length: SLIDES - 1 }, (_, i) => ({ cue: i + 1, waitMs: E_GAP_MS }));
      const win = await runWindow(context, 'E', script, { q });
      noVerdict(win.s, win.t0);
      const c = classify('arm E', win);
      const raw: RawGo[] = c.gos.map((g) => ({
        delayMs: g.flipAt === undefined || g.cls === 'stale' ? null : g.flipAt - g.at,
        late: g.cls !== 'ok' && g.cls !== 'standin',
        openMs: g.successorAt === Number.POSITIVE_INFINITY ? E_GAP_MS : g.successorAt - g.at,
      }));
      if (raw.length !== script.length)
        throw new Error(`arm E: ${raw.length} GOs judged of ${script.length} sent`);
      return { w: censorWindow(raw, FRAME_MS), first: raw[0]!.delayMs };
    }

    /**
     * Arm E (Q98.a, Q100.a, Q101.b, Q102.a, Q103.a; NON-blocking at 1080 by Q105.b) and E4k (FYI): windows with pictures
     * and with `?picture=off` INTERLEAVED in time (on, off, on, ...), every GO's flip delay; the rank test of both
     * rules is PRINTED with its smallest attainable p, the resampled A/A, the power at +0.7 late flips and the rule
     * Q103.a picks, plus each window's first-GO figure (Q113.a: the cold start is never silently dropped). It throws
     * only on an invalid measurement (dropped records, no windows, a GO not judged).
     */
    for (const [name, res, perSide] of [
      ['E', '1920x1080', 15],
      ['E4k', '3840x2160', 5],
    ] as const)
      nightlyAt(res)(
        `arm ${name}: GO timing with pictures against ?picture=off, interleaved windows (printed, not judged)`,
        async ({ context }) => {
          test.setTimeout(3_600_000);
          const q = `test=1&renderer=2d&res=${res}`;
          const on: EWindow[] = [];
          const off: EWindow[] = [];
          const firsts: string[] = [];
          for (let i = 0; i < perSide; i++) {
            const a = await eWindow(context, q);
            const b = await eWindow(context, `${q}&picture=off`);
            on.push(a.w);
            off.push(b.w);
            firsts.push(`${a.first?.toFixed(1) ?? 'never'}/${b.first?.toFixed(1) ?? 'never'}`);
          }
          const lines: string[] = [
            `arm ${name} (${res}, ${perSide} windows a side, interleaved): first-GO delay on/off ${firsts.join(' ')}`,
          ];
          for (const mode of ['per-window', 'per-go'] as const) {
            const g = rankGate(armEFigures(on, off, mode));
            lines.push(`${mode}:`, ...g.lines.map((l) => `  ${l}`));
          }
          const med = (ws: EWindow[]) =>
            quantile(
              ws.flatMap((w) => w.gos.map((x) => x.delayMs)),
              0.5,
            );
          lines.push(`median flip delay: pictures ${med(on).toFixed(1)} ms, off ${med(off).toFixed(1)} ms`);
          const aa = aaRate(off, { runs: 200, perSide, mode: 'per-go', seed: 7 });
          const power = powerRate(off, {
            runs: 200,
            perSide,
            mode: 'per-go',
            seed: 8,
            extra: 0.7,
            frameMs: FRAME_MS,
          });
          lines.push(
            chooseArmERule({ aa, power }).line,
            'arm E is non-blocking at 1080 (Q105.b); E4k is FYI',
          );
          console.log(lines.join('\n'));
        },
      );
  });
}

// ---- arm H (moved from prerender-lo.spec.ts: registered on both hubs, last in each file) ----

/**
 * B1 arm H (registered last on both hubs: @nightly on the hub WITH LibreOffice, Q124.a; in the PR job on the hub
 * without it) (Q140): "the first GO with no
 * picture flips as on time as the base's". One run is ONE variant for its whole life (`ARMH_VARIANT`; never on and
 * off paired in one run, so shared noise cannot cancel a defect), measured over WINDOWS sequential windows of
 * GOS_PER_WINDOW GOs, each after a quiet pause. The deck alternates pictured slides (a seeded 1920 picture of
 * noise) and plain slides (no pre-render: the base path), so every plain GO's next cue is a pictured one whose
 * picture is prepared during it (hypothesis H1).
 *
 * Per GO: hold = the ring's first flip of the cue at or after the link's receipt (trace 'go' mono) minus that
 * receipt (both monoNow, one page). A GO is late when it never flipped before the next GO or its hold is above
 * HOLD_BOUND_MS (owner-pinned 183.3). Every late GO is attributed (armh-classify.ts) and the per-variant ledger line
 * is appended to `ARMH_LEDGER` when set. Gate (armHGate, owner Q140): no late PLAIN GO (blocking; @nightly on this
 * hub, Q124.a); the plain P50/P99 and their split by the cue a GO leaves are printed as evidence, not judged (the
 * render-side composite of the outgoing picture stays deferred, Q118/O1, on the post-B1 list).
 *
 * Variants (the output's `?h=` and `?picture=off`, test mode): off (a: the base path), on (shipping), order (b),
 * nonext (c), norows (d: the deck is not seeded), admit (e), nofill (g), defer (C1-int: the next cue's arm, its
 * stand-in included, held ADMIT_WINDOW_MS after each GO). Reconstructed: the cadence (GAP_MS), the window shape and
 * the deck; listed in the PR.
 */

const VARIANT = process.env.ARMH_VARIANT ?? 'on';
const RUN = process.env.ARMH_RUN ?? `${VARIANT}-${Date.now()}`;
const LEDGER = process.env.ARMH_LEDGER;
const H_SLIDES = 20;
const WINDOWS = Number(process.env.ARMH_WINDOWS ?? 10);
const GOS_PER_WINDOW = H_SLIDES - 1;
/** RECONSTRUCTION: the GO cadence of a paced Next, and the quiet before each window. */
const GAP_MS = 350;
const QUIET_MS = 2000;

const VARIANTS: Record<string, { q: string; seed: boolean; armH: string }> = {
  off: { q: '&picture=off', seed: true, armH: '' },
  on: { q: '', seed: true, armH: '' },
  order: { q: '&h=order', seed: true, armH: 'order' },
  nonext: { q: '&h=nonext', seed: true, armH: 'nonext' },
  norows: { q: '', seed: false, armH: '' },
  admit: { q: '&h=admit', seed: true, armH: 'admit' },
  nofill: { q: '&h=nofill', seed: true, armH: 'nofill' },
  defer: { q: '&h=defer', seed: true, armH: 'defer' },
};

/**
 * The deck (`ARMH_DECK`): 'alt' (default) alternates pictured and plain slides, so every plain GO leaves a pictured
 * cue AND arms a pictured one; 'pairs' (continuation 3) is pictured, pictured, plain, plain, ...: a plain GO either
 * leaves a pictured cue and arms a plain one (cues 2, 6, ...) or leaves a plain cue and arms a pictured one (3, 7,
 * ...), so the summary's split tells the outgoing picture's cost from the next cue's.
 */
const DECK = process.env.ARMH_DECK ?? 'alt';
if (DECK !== 'alt' && DECK !== 'pairs') throw new Error(`ARMH_DECK ${DECK} is neither alt nor pairs`);
const hPictured = (s: number) => (DECK === 'pairs' ? s % 4 < 2 : s % 2 === 0);

function hSlide(s: number) {
  return {
    id: `hs${s}`,
    objects: [
      {
        id: `ht${s}`,
        type: 'text',
        box: { x: 120, y: 340, w: 1680, h: 400, rotation: 0 },
        text: `${hPictured(s) ? 'Pictured' : 'Plain'} slide ${s + 1}`,
        style: { ...DEFAULT_LYRIC_STYLE },
        opacity: 1,
      },
    ],
    ...(hPictured(s) ? { prerender: { why: ['count'], live: [] } } : {}),
  };
}

type Row = {
  idx: number;
  cue: number;
  hasRow: boolean;
  hold: number | null;
  /** The link's part: receipt to the send of the cue's flip (trace 'flip'); null when not traced. */
  linkMs: number | null;
  late: boolean;
  cls: HClass | 'ok';
  why: string;
};

const pct = (xs: number[], q: number) => (xs.length ? quantile(xs, q) : Number.NaN);

/** Registers arm H for one hub (its own hub per run, `o.port`). */
export function armH(o: ArmsOptions): void {
  test.describe(o.title, () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only (the B1 output arms)');

    test(
      `arm H: the first GO with no picture flips as on time as the base's (variant ${VARIANT})${o.lo ? ' @nightly' : ''}`,
      o.lo ? { tag: '@nightly' } : {},
      async ({ context }) => {
        test.setTimeout(900_000);
        const v = VARIANTS[VARIANT];
        if (!v) throw new Error(`ARMH_VARIANT ${VARIANT} is none of ${Object.keys(VARIANTS).join(', ')}`);
        const hub = HubProcess.fresh(o.port);
        if (!o.lo) hub.env.ORDO_LIBREOFFICE = 'off';
        hub.env.ORDO_PRERENDER = 'on';
        await hub.start();
        let api: APIRequestContext | undefined;
        try {
          api = await hubApi(o.port);
          const a = api;
          const health = await apiJson<{ prerender?: string; libreoffice?: unknown }>(a, 'health');
          if (health.prerender !== 'on')
            throw new Error(`hub /health prerender is ${health.prerender}, not on`);
          const deck = await apiJson<{ id: string }>(a, 'presentations', {
            post: presentationBody(
              'B1 arm H',
              Array.from({ length: H_SLIDES }, (_, s) => hSlide(s)),
            ),
          });
          if (v.seed)
            for (let s = 0; s < H_SLIDES; s++) {
              if (!hPictured(s)) continue;
              const r = await seedPicture(a as unknown as SeedApi, deck.id, {
                size: 1920,
                slideId: `hs${s}`,
                rgb: [(s * 37) % 200, 70, 140],
                noise: 0.35,
              });
              if (!r.ok) throw new Error(`seeding slide ${s}: ${r.status} ${r.message}`);
            }
          const pl = await apiJson<{ id: string }>(a, 'playlists', {
            post: {
              name: 'B1 arm H',
              items: [{ id: 'deck', kind: 'presentation', presentationId: deck.id }],
            },
          });
          let evN = 0;
          const event = (e: Record<string, unknown>) =>
            apiJson(a, 'live/events', { post: { id: `h-${Date.now()}-${evN++}`, event: e } });
          await event({ k: 'goLive', playlistId: pl.id });
          const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
          const out = outs.find((x) => x.hostIndex === 1 && x.kind !== 'stage')!;
          const p = await roleWindow(
            context,
            o.port,
            out,
            { width: 1920, height: 1080 },
            `test=1&renderer=2d&res=1920x1080${v.q}`,
          );
          await cacheReady(p);
          await p.bringToFront();
          const tel = await p.evaluate(() =>
            (window as unknown as { __ordo: { telemetry(): Record<string, unknown> } }).__ordo.telemetry(),
          );
          // The variant really applied (the top risk: a toggle that silently did nothing).
          expect(String(tel.armH ?? ''), 'the output echoes the variant').toBe(v.armH);
          const sent: number[] = [];
          const go = async (cue: number) => {
            sent.push(cue);
            await event({ k: 'go', cueIndex: cue, at: Date.now() });
          };
          const t0 = Date.now();
          for (let w = 0; w < WINDOWS; w++) {
            await go(0);
            await p.waitForTimeout(QUIET_MS);
            for (let c = 1; c <= GOS_PER_WINDOW; c++) {
              await go(c);
              await p.waitForTimeout(GAP_MS);
            }
          }
          await p.waitForTimeout(1500);
          const s = await snap(p, 'H');
          const windowMs = Date.now() - t0;
          // Guards before any verdict: one 'go' record per GO sent, and the ring recorded flips (else nothing is measured).
          expect(
            s.gos.map((g) => g.cue),
            'one go record per GO sent, in order',
          ).toEqual(sent);
          const flips = s.ring.records.filter((r) => r.kind === 'flip');
          expect(flips.length, 'the ring recorded flips').toBeGreaterThan(sent.length / 2);
          const rows: Row[] = [];
          for (let i = 0; i < s.gos.length; i++) {
            const g = s.gos[i]!;
            const next = s.gos[i + 1]?.mono ?? Number.POSITIVE_INFINITY;
            const f = flips.find((r) => r.cue === g.cue && r.at >= g.mono && r.at < next);
            const hold = f ? f.at - g.mono : null;
            const hasRow = v.seed && hPictured(g.cue);
            const late = hold === null || hold > HOLD_BOUND_MS;
            let cls: HClass | 'ok' = 'ok';
            let why = '';
            if (late) {
              const at = classifyGo({ go: g, flipAt: f ? f.at : null, hasRow }, s.trace, s.ring);
              cls = at.cls;
              why = at.why;
            }
            const sentFlip = s.trace.records.find(
              (r) => r.kind === 'flip' && r.cue === g.cue && r.mono >= g.mono && r.mono < next,
            );
            const linkMs = sentFlip ? sentFlip.mono - g.mono : null;
            rows.push({ idx: i, cue: g.cue, hasRow, hold, linkMs, late, cls, why });
          }
          // The first GO of the window opens it (a jump back to cue 0): judged, but the gate is on plain GOs.
          const plain = rows.filter((r) => !hPictured(r.cue));
          const pic = rows.filter((r) => hPictured(r.cue));
          const holds = (xs: Row[]) => xs.flatMap((r) => (r.hold === null ? [] : [r.hold]));
          const linkOf = (xs: Row[]) => xs.flatMap((r) => (r.linkMs === null ? [] : [r.linkMs]));
          const renderOf = (xs: Row[]) =>
            xs.flatMap((r) => (r.linkMs === null || r.hold === null ? [] : [r.hold - r.linkMs]));
          if (process.env.ARMH_DUMP)
            writeFileSync(
              process.env.ARMH_DUMP,
              JSON.stringify({ gos: s.gos, trace: s.trace.records, ring: s.ring.records }),
            );
          function splitByPrev() {
            const leaving = (pic: boolean) => plain.filter((r) => r.cue > 0 && hPictured(r.cue - 1) === pic);
            const o: Record<string, number> = {};
            for (const [k, xs] of [
              ['afterPic', leaving(true)],
              ['afterPlain', leaving(false)],
            ] as const) {
              if (!xs.length) continue;
              o[`plain_${k}_n`] = xs.length;
              o[`plain_${k}_P50`] = +pct(holds(xs), 0.5).toFixed(1);
              o[`plain_${k}_P99`] = +pct(holds(xs), 0.99).toFixed(1);
              o[`plain_${k}_renderP50`] = +pct(renderOf(xs), 0.5).toFixed(1);
              o[`plain_${k}_renderP99`] = +pct(renderOf(xs), 0.99).toFixed(1);
            }
            return o;
          }
          const classes: Record<string, number> = {};
          for (const r of rows) if (r.late) classes[r.cls] = (classes[r.cls] ?? 0) + 1;
          const lateRows = rows.filter((r) => r.late);
          const summary = {
            ts: new Date().toISOString(),
            build: execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim(),
            variant: VARIANT,
            run: RUN,
            cpus: process.env.ARMH_CPUS ?? '',
            hub: o.lo ? 'lo' : 'no-lo',
            load1: Number(execFileSync('cat', ['/proc/loadavg']).toString().split(' ')[0]),
            compositor: s.compositor,
            gos: rows.length,
            windowMs,
            latePlain: plain.filter((r) => r.late).length,
            latePictured: pic.filter((r) => r.late).length,
            plainP50: +pct(holds(plain), 0.5).toFixed(1),
            plainP99: +pct(holds(plain), 0.99).toFixed(1),
            plainMax: +Math.max(...holds(plain)).toFixed(1),
            picturedP99: +pct(holds(pic), 0.99).toFixed(1),
            // The plain hold split: the link's part (receipt to the flip's send) and the renderer's (send to presented).
            plainLinkP50: +pct(linkOf(plain), 0.5).toFixed(1),
            plainLinkP99: +pct(linkOf(plain), 0.99).toFixed(1),
            plainRenderP50: +pct(renderOf(plain), 0.5).toFixed(1),
            plainRenderP99: +pct(renderOf(plain), 0.99).toFixed(1),
            picturedMax: +Math.max(...holds(pic)).toFixed(1),
            deck: DECK,
            // The plain GOs by the cue they leave (the one before: pictured or plain), whole hold and renderer's part.
            ...splitByPrev(),
            classes,
            dropped: s.trace.dropped + s.ring.dropped,
            stallRuns: s.ring.records.filter((r) => r.kind === 'stall-run').length,
          };
          console.log(`arm H ${JSON.stringify(summary)}`);
          for (const r of lateRows)
            console.log(
              `  late GO #${r.idx} cue ${r.cue} (${r.hasRow ? 'pictured' : 'plain'}): ${r.hold === null ? 'never flipped' : `${r.hold.toFixed(1)} ms`} ${r.cls} ${r.why}`,
            );
          // The tail, attributed whether late or not: the five slowest plain GOs (Step 0 reads causes from it).
          const tail = plain
            .filter((r) => r.hold !== null)
            .sort((x, y) => y.hold! - x.hold!)
            .slice(0, 5)
            .map((r) => {
              const g = s.gos[r.idx]!;
              const f = flips.find((x) => x.cue === g.cue && x.at >= g.mono)!;
              const at = classifyGo({ go: g, flipAt: f.at, hasRow: r.hasRow }, s.trace, s.ring);
              return {
                cue: r.cue,
                hold: +r.hold!.toFixed(1),
                link: r.linkMs === null ? null : +r.linkMs.toFixed(1),
                cls: at.cls,
              };
            });
          const tailClasses: Record<string, number> = {};
          for (const x of tail) tailClasses[x.cls] = (tailClasses[x.cls] ?? 0) + 1;
          console.log(`  slowest plain GOs: ${JSON.stringify(tail)}`);
          Object.assign(summary, { tail: tail.map((x) => [x.hold, x.link, x.cls]), tailClasses });
          if (LEDGER) appendFileSync(LEDGER, `${JSON.stringify(summary)}\n`);
          // Q140: the gate blocks only on late plain GOs; the P50/P99 split above is printed evidence.
          const gate = armHGate(
            rows.map((r) => ({ idx: r.idx, cue: r.cue, hold: r.hold, pictured: hPictured(r.cue) })),
          );
          console.log(
            `  gate (Q140): ${gate.blocking.length} late plain GOs; plain P50 ${gate.plainP50.toFixed(1)} P99 ${gate.plainP99.toFixed(1)} ms (evidence, not judged)`,
          );
          expect(gate.blocking, 'plain GOs over the hold bound').toEqual([]);
        } finally {
          await api?.dispose();
          hub.kill();
        }
      },
    );
  });
}

/**
 * Pre-flip safety (plan 1.7, hub without LibreOffice, PR job): with the hub's picture capability OFF while pictures
 * are stored the output takes main's base path: no picture, stand-in or fallback job is sent, nothing is armed, no
 * give-up, every flip is the base path's ('other'), and no seeded picture file is fetched. Before the switch commit
 * this was ORDO_PRERENDER=auto (store open, capability off); since B1 (PRERENDER_ON true) `auto` is on, so the arm
 * stores the pictures on a hub started with ORDO_PRERENDER=on and restarts the same hub with ORDO_PRERENDER=off, the
 * rollback of ADR 0017 (stored pictures are kept, Q36.b).
 */
export function preFlipSafety(o: { port: number }): void {
  test.describe('B1 pre-flip safety, hub without LibreOffice', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only (the B1 output arms)');
    test('pre-flip safety: with the capability off and picture rows stored the output takes the base path', async ({
      context,
    }) => {
      test.setTimeout(240_000);
      const hub = HubProcess.fresh(o.port);
      hub.env.ORDO_LIBREOFFICE = 'off';
      hub.env.ORDO_PRERENDER = 'on';
      await hub.start();
      let api = await hubApi(o.port);
      try {
        const deck = await apiJson<{ id: string }>(api, 'presentations', {
          post: presentationBody(
            'B1 pre-flip',
            Array.from({ length: 6 }, (_, s) => pictured(s)),
          ),
        });
        const files: string[] = [];
        for (let s = 0; s < 6; s++) {
          const r = await seedPicture(api as unknown as SeedApi, deck.id, {
            size: 1920,
            slideId: `ps${s}`,
            rgb: [(s * 53) % 200, 90, 150],
          });
          if (!r.ok) throw new Error(`seeding slide ${s}: ${r.status} ${r.message}`);
          files.push(r.file);
        }
        // The rollback: the same hub, its pictures stored, started again with the switch off.
        await api.dispose();
        hub.kill();
        hub.env.ORDO_PRERENDER = 'off';
        await hub.start();
        api = await hubApi(o.port);
        const caps = await apiJson<{ prerender: { state: string; setting: string } }>(api, 'capabilities');
        expect(
          caps.prerender.state,
          "the hub's picture capability after the restart with ORDO_PRERENDER=off",
        ).toBe('off');
        const pl = await apiJson<{ id: string }>(api, 'playlists', {
          post: {
            name: 'B1 pre-flip',
            items: [{ id: 'deck', kind: 'presentation', presentationId: deck.id }],
          },
        });
        let n = 0;
        const ev = (e: Record<string, unknown>) =>
          apiJson(api, 'live/events', { post: { id: `pf-${Date.now()}-${n++}`, event: e } });
        await ev({ k: 'goLive', playlistId: pl.id });
        const outs = await apiJson<OutputRec[]>(api, 'settings/outputs');
        const out = outs.find((x) => x.hostIndex === 1 && x.kind !== 'stage')!;
        const fetched: string[] = [];
        context.on('request', (r) => {
          if (files.some((f) => r.url().includes(f))) fetched.push(r.url());
        });
        const p = await roleWindow(context, o.port, out, { width: 1920, height: 1080 }, Q);
        await cacheReady(p);
        await p.bringToFront();
        for (const c of [0, 1, 4, 2, 5]) {
          await ev({ k: 'go', cueIndex: c, at: Date.now() });
          await p.waitForTimeout(1200);
        }
        const s = await snap(p, 'pre-flip');
        const picture = s.trace.records.filter(
          (r) =>
            (r.kind === 'send' &&
              r.jobKind !== undefined &&
              ['picture', 'standin', 'fallback'].includes(r.jobKind)) ||
            r.kind === 'arm' ||
            r.kind === 'giveup' ||
            r.kind === 'fbstart',
        );
        const whats = [...new Set(s.ring.records.filter((r) => r.kind === 'flip').map((r) => r.what))];
        console.log(
          `pre-flip safety: capability ${JSON.stringify(caps.prerender)}, ${s.gos.length} GOs, ring flips of ${JSON.stringify(whats)}, picture records ${picture.length}, seeded files fetched ${fetched.length}`,
        );
        expect(
          s.gos.map((g) => g.cue),
          'every GO received',
        ).toEqual([0, 1, 4, 2, 5]);
        expect(
          picture.map((r) => [r.kind, r.jobKind ?? '', r.key.slice(0, 16)]),
          'picture-path records with the capability off',
        ).toEqual([]);
        expect(whats, 'every flip the base path').toEqual(['other']);
        expect(fetched, 'a seeded picture file fetched').toEqual([]);
        await p.close();
      } finally {
        await api.dispose();
        hub.kill();
      }
    });
  });
}
