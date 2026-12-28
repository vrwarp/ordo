import { GO_COUNTER_INTS, GoCounterReader, GoCounterWriter } from '@ordo/renderer/go-counter.ts';
import type { ToAsset } from '@ordo/renderer/messages.ts';
import { describe, expect, it } from 'vitest';
import { REFRESH_FADE_MS } from './late.ts';
import { LinkTrace } from './link-trace.ts';
import {
  ADMIT_WINDOW_MS,
  type FlipCue,
  type FromRenderPicture,
  type LinkTraceRecord,
  PING_CONFIRM_MS,
  RANK_LIVE_FALLBACK,
  RANK_LIVE_PICTURE,
  type ToRenderPicture,
  freshSilentLimitMs,
  silentLimitMs,
  standInKey,
  traceMissing,
} from './picture-contract.ts';
import {
  type AssetIn,
  type AssetOut,
  type FailOf,
  FakeAssetSide,
  FakeRenderSide,
  ManualClock,
  fallbackJob,
} from './picture-fakes.test-util.ts';
import { ARMED_RESEND_MAX, PictureLink, type PicturedSlide } from './picture-link.ts';
import type { ArmHSwitches } from './switches.ts';
import { RealAssetSide } from './asset-side.real.test-util.ts';
import { RealRenderSide, type Started, startEngine } from './render-side.real.test-util.ts';

/**
 * Which sides the rig runs on: the contract fakes (Track C1), or the REAL render side (RenderEngine stacks, CueFlips,
 * FlipRing) and the REAL asset picture queue (PictureQueue on its modelled thread) on the same ManualClock (C1-int).
 * Every case below runs on both.
 */
export type Pair = 'fake' | 'real';
/** Real render engines start asynchronously: a pool started up front (one engine a rig). */
const enginePool: Started[] = await Promise.all(Array.from({ length: 96 }, () => startEngine()));

const LAYER = 1;
/** The cue of a `{t:'job'}` send (a slide job's cueIndex). */
const jobCue = (m: unknown) => (m as { job: { cueIndex?: number } }).job.cueIndex;
const fb = (cue: number) => `sl|m|sig|${cue}|s${cue}|`;
const pic = (cue: number) => `pic|${'a'.repeat(60)}${cue}`;
/** A B2 composite's draw (the live set over the picture), keyed as its picture. */
const composite = (key: string): NonNullable<PicturedSlide['draw']> =>
  fallbackJob(key, { layer: LAYER, cue: 1 }) as NonNullable<PicturedSlide['draw']>;
const slide = (cue: number, o: Partial<PicturedSlide> = {}): PicturedSlide => ({
  cue,
  layer: LAYER,
  fallbackKey: fb(cue),
  pictureKey: pic(cue),
  hash: `h${cue}`,
  w: 1920,
  h: 1080,
  job: fallbackJob(fb(cue), { layer: LAYER, cue }),
  fadeMs: 0,
  at: 0,
  ...o,
});

type Opts = {
  /** ms a key's job takes in the fake asset worker (default 20). */
  dur?: (key: string) => number;
  failOf?: FailOf;
  blockOf?: (key: string) => number;
  /** A job of this key never settles (the asset side's HUNG input). */
  hangKey?: string;
  deadTimers?: boolean;
  /** The sides (default 'fake'). */
  pair?: Pair;
  /** Link -> render port delay in ms (C1-int R1): render messages arrive this much later. */
  renderDelay?: number;
  /** Every timer fires this much late (C1-int R6: a 35 ms late give-up timer). */
  timerLate?: number;
  /** A second layer of every cue (rule g companion, C1-int R3/R4): its content `tx|<cue>` is drawn at the GO. */
  companion?: number;
  /** Arm H's toggles (switches.ts `?h=`). */
  armH?: ArmHSwitches;
  /** The window's warm SILENT limit (Q143, `silentLimitMs`); absent: the 1080 one. */
  silentMs?: number;
  /** The window's fresh grace (Q145, `freshSilentLimitMs`); absent: the 1080 one. */
  freshMs?: number;
  /** A delivered picture that never reaches the render side (evicted on arrival): true drops this delivery. */
  lostOffer?: (key: string) => boolean;
  /** The link's hub clock runs this far ahead of the render worker's (an offset step not yet sent on). */
  hubSkew?: number;
  /** A delivered picture the render worker does not keep: a pictureGone 'refused' (its stack let it go). */
  refuseOffer?: (key: string) => boolean;
  /** A fallback draw of these keys fails: the worker answers an 'error' with its ids, not a 'done' (O12). */
  fallbackFails?: (key: string) => boolean;
  /** Called right after the render side was offered a delivered picture (C1-int R1/R3: an arm that overtakes). */
  afterOffer?: (key: string, offer: (layer: number, key: string, cue: number) => void) => void;
  /** What LinkCore passes as `live`'s `onScreen` (the cue already shown by the base path); absent: false. */
  onScreen?: boolean;
};

/** The companion layer's content of a cue (C1-int R3/R4). */
const tx = (cue: number) => `tx|${cue}`;

/** PictureLink wired to the contract fakes on one ManualClock; a frame every 16 ms; every message routed. */
function rigOn(o: Opts = {}) {
  const clock = new ManualClock();
  const sideOpts = {
    clock,
    // A stand-in is one slice (at most SLICE_CAP_MS): a longer one would block the fake's thread.
    durationOf: (k: string) => (k.startsWith('si:') ? Math.min(40, o.dur?.(k) ?? 5) : (o.dur?.(k) ?? 20)),
    failOf: o.failOf,
    blockOf: o.blockOf,
    hangKey: o.hangKey,
  };
  const real = o.pair === 'real';
  const asset = real ? new RealAssetSide(sideOpts) : new FakeAssetSide(sideOpts);
  const engine = real ? enginePool.shift() : undefined;
  if (real && !engine) throw new Error('engine pool exhausted: raise its size');
  let render = engine ? new RealRenderSide(engine) : new FakeRenderSide();
  const toRender: (ToRenderPicture & { at0: number })[] = [];
  const toAsset: (ToAsset & { at0: number })[] = [];
  const fromRender: (FromRenderPicture & { at0: number })[] = [];
  const restarts: number[] = [];
  const diag: string[] = [];
  const cueOf = new Map<string, number>();
  const trace = new LinkTrace(
    { now: () => 1_700_000_000_000 + clock.now(), mono: () => clock.now() },
    {
      enabled: true,
      strict: true,
    },
  );
  let syncs = 0;
  const pl: PictureLink = new PictureLink({
    now: () => clock.now(),
    hubNow: () => clock.now() + (o.hubSkew ?? 0),
    after: (ms, fn) => (o.deadTimers ? () => {} : clock.after(ms + (o.timerLate ?? 0), fn)),
    postRender: (m) => {
      toRender.push({ ...m, at0: clock.now() });
      if (o.renderDelay) clock.after(o.renderDelay, () => render.send(m, clock.now()));
      else render.send(m, clock.now());
    },
    postAsset: (m) => {
      toAsset.push({ ...m, at0: clock.now() });
      if (m.t === 'picture') cueOf.set(m.job.key, m.job.cue);
      if (m.t === 'standIn') cueOf.set(m.meta.key, m.meta.cue);
      asset.send(m as AssetIn);
    },
    sendFallback: (job, fields) => {
      cueOf.set(job.key, job.cueIndex);
      toAsset.push({ t: 'job', job, role: 'live', fallback: fields, at0: clock.now() });
      asset.send({ t: 'job', job, role: 'live', fallback: fields });
    },
    held: (k) => {
      const h = render.held(LAYER);
      return k !== '' && (h.live === k || h.armed === k || h.queued === k);
    },
    flipped: () => {},
    requestSync: () => {
      syncs++;
    },
    ...(o.companion === undefined
      ? {}
      : {
          companions: (cue: number, seq: number | undefined) => {
            const layer = o.companion!;
            const h = render.held(layer);
            const k = tx(cue);
            if (seq !== undefined && h.live !== k && h.armed !== k && h.queued !== k) return [];
            return [{ layer, key: k }];
          },
        }),
    restartAsset: (gen) => restarts.push(gen),
    diag: (l) => diag.push(l),
    trace,
    ...(o.armH ? { armH: o.armH } : {}),
    ...(o.silentMs !== undefined ? { silentMs: o.silentMs } : {}),
    ...(o.freshMs !== undefined ? { freshMs: o.freshMs } : {}),
  });
  let live: PicturedSlide | undefined;
  let armed: PicturedSlide | undefined;
  /** Q146 (F12): asset -> link messages taken before `holdUntil` wait and arrive then, in order (a port delay). */
  let holdUntil = Number.NEGATIVE_INFINITY;
  let heldBack: AssetOut[] = [];
  const fromAsset = (): AssetOut[] => {
    const got = asset.take();
    if (clock.now() < holdUntil) {
      heldBack.push(...got);
      return [];
    }
    const all = [...heldBack, ...got];
    heldBack = [];
    return all;
  };
  const pump = () => {
    for (let i = 0; i < 4; i++) {
      for (const m of fromAsset()) {
        const now = clock.now();
        if (m.t === 'picture') {
          const refused = m.outcome === 'delivered' && !!o.refuseOffer?.(m.key);
          if (m.outcome === 'delivered' && !refused && !o.lostOffer?.(m.key)) {
            render.offer(m.layer, m.key, now, { what: 'picture', job: m.job, cue: cueOf.get(m.key) ?? -1 });
            o.afterOffer?.(m.key, (layer, key, cue) =>
              render.offer(layer, key, clock.now(), { what: 'picture', cue }),
            );
          }
          pl.onReport(m);
          if (refused)
            pl.onGone({
              t: 'pictureGone',
              layer: m.layer,
              key: m.key,
              at: now,
              seq: 1e6,
              slot: 'stack',
              why: 'refused',
            });
        } else if (m.t === 'standIn') {
          if (m.outcome === 'delivered')
            render.offer(m.layer, m.key, now, { standIn: { cue: m.cue }, what: 'standin', job: m.job });
          pl.onStandIn(m);
        } else if (m.t === 'done' && o.fallbackFails?.(m.key)) {
          pl.onFallbackFailed(m.key, m.gen ?? -1, m.job ?? -1, 'chaos: fallback failed');
        } else if (m.t === 'done') {
          render.offer(m.layer, m.key, now, { what: 'fallback', job: m.job, cue: cueOf.get(m.key) ?? -1 });
          pl.onFallbackDone(m.key, m.gen, m.job);
        } else if (m.t === 'beat') pl.onBeat(m);
        else if (m.t === 'span') pl.onSpan(m);
        else if (m.t === 'pong') pl.onPong(m);
        pl.check();
      }
      for (const m of render.take()) {
        fromRender.push({ ...m, at0: clock.now() } as FromRenderPicture & { at0: number });
        if (m.t === 'flipAck') pl.onFlipAck(m);
        else if (m.t === 'pictureHeld') pl.onHeld(m);
        else if (m.t === 'pictureGone') pl.onGone(m);
        pl.check();
      }
    }
  };
  const sync = () => {
    // As LinkCore (pictureFor): a cue whose picture failed is no longer pictured, unless the race keeps it (O12).
    if (live && (!pl.hasFailed(live.pictureKey) || pl.keeps(live.cue, live.pictureKey)))
      pl.live(live, o.onScreen ?? false);
    else pl.livePlain();
    pl.arm(armed);
    pump();
  };
  /** Let `ms` pass in 1 ms steps: frames every 16 ms, a sync after any change, presented cues told. */
  const run = (ms: number) => {
    for (let i = 0; i < ms; i++) {
      clock.advance(1);
      if (clock.now() % 16 === 0) {
        render.frame(clock.now(), 16);
        const flips = render.ring.snapshot().records.filter((r) => r.kind === 'flip');
        pl.presented(flips.at(-1)?.cue);
      }
      pump();
      if (syncs) {
        syncs = 0;
        sync();
      }
    }
  };
  return {
    clock,
    asset,
    render,
    pl,
    trace,
    toRender,
    toAsset,
    fromRender,
    restarts,
    diag,
    run,
    /** A GO to `cue` (stamped in the handler), its state applied (a sync), the next cue armed if given. */
    go(cue: number, next?: number, so: Partial<PicturedSlide> = {}) {
      pl.goReceived(cue);
      // the companion layer's content is drawn by the base path at the GO (held at once here)
      if (o.companion !== undefined) render.offer(o.companion, tx(cue), clock.now());
      live = slide(cue, so);
      armed = next === undefined ? undefined : slide(next);
      sync();
    },
    /** A live edit of the live cue (same cue, new keys): no GO. */
    edit(o: Partial<PicturedSlide>) {
      const cue = live!.cue;
      live = slide(cue, { ...o, job: fallbackJob(o.fallbackKey ?? fb(cue), { layer: LAYER, cue }) });
      sync();
    },
    /** The state shows `cue` live with no GO seen (restore, take-over). */
    setLive(cue: number | undefined, next?: number) {
      live = cue === undefined ? undefined : slide(cue);
      armed = next === undefined ? undefined : slide(next);
      sync();
    },
    /** A sync with no change (C1-int R7). */
    sync,
    /** The render worker restarted (Supervisor): a new render side that holds nothing, the link told, a sync. */
    restartRender() {
      if (real) {
        const next = enginePool.shift();
        if (!next) throw new Error('engine pool exhausted: raise its size');
        render = new RealRenderSide(next);
      } else render = new FakeRenderSide();
      pl.onRenderGen();
      sync();
    },
    watch(gen = 0) {
      pl.onAssetGen(gen);
      sync();
    },
    /** Q146 (F12): the asset port delivers nothing to the link for `ms` from now, then all of it at once. */
    holdAsset(ms: number) {
      holdUntil = clock.now() + ms;
    },
    flipCues: () => toRender.filter((m): m is FlipCue & { at0: number } => m.t === 'flipCue'),
    sends: (t: string) => toAsset.filter((m) => m.t === t),
    records: (kind?: string): LinkTraceRecord[] =>
      trace.snapshot().records.filter((r) => kind === undefined || r.kind === kind),
  };
}

describe.each<Pair>(['fake', 'real'])(
  'B1 picture race on the %s sides (Q107, Q119, Q131; ADR 0017 Decisions 2-3; C1-int L1)',
  (pair) => {
    const rig = (o: Opts = {}) => rigOn({ pair, ...o });
    it("a picture job's run (JobSlice) is traced as 'slice' with the worker's times, of the current generation only", () => {
      const t = rig();
      t.watch(3);
      t.pl.onSlice({ t: 'slice', key: 'pic|a|1920', job: 7, gen: 3, what: 'run', from: 100, to: 112.5 });
      t.pl.onSlice({ t: 'slice', key: 'pic|b|1920', job: 8, gen: 2, what: 'decode', from: 100, to: 140 });
      expect(t.records('slice')).toEqual([
        expect.objectContaining({ key: 'pic|a|1920', job: 7, gen: 3, from: 100, to: 112.5, sliceOf: 'run' }),
      ]);
    });

    it('probe ready at the GO: one flipCue, zero fallback and zero picture jobs (test 4)', () => {
      const t = rig();
      t.watch();
      t.go(1, 2);
      t.run(300);
      const before = t.toAsset.length;
      const flips = t.flipCues().length;
      t.go(2, 3);
      t.run(5);
      const after = t.toAsset.slice(before);
      expect(after.filter((m) => m.t === 'job')).toEqual([]);
      expect(after.filter((m) => m.t === 'picture' && m.job.cue === 2)).toEqual([]);
      const f = t.flipCues().slice(flips);
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({ cue: 2, layers: [{ layer: LAYER, key: pic(2) }] });
    });

    it('not ready at the GO: expectFlip, fallback R0, picture R1 and the live stand-in, all in the GO turn (Q119)', () => {
      const t = rig({ dur: () => 1000 });
      t.watch();
      t.go(1);
      const order = t.toAsset.filter((m) => m.t !== 'watch').map((m) => [m.t, m.at0]);
      expect(order).toEqual([
        ['job', 0],
        ['picture', 0],
        ['standIn', 0],
      ]);
      const job = t.sends('job')[0] as Extract<ToAsset, { t: 'job' }>;
      expect(job.fallback).toMatchObject({ fallbackFor: pic(1), rank: RANK_LIVE_FALLBACK, go: 1 });
      const p = t.sends('picture')[0] as Extract<ToAsset, { t: 'picture' }>;
      expect(p.job).toMatchObject({ rank: RANK_LIVE_PICTURE, role: 'live', go: 1 });
      // D4: the expectFlip goes out before the stand-in job (the slot refuses an unexpected cue); only the GO's
      // goSeen (in its handler, GateFix3) precedes it
      expect(t.toRender.map((m) => m.t)).toEqual(['goSeen', 'expectFlip']);
      expect(t.toRender[0]).toMatchObject({ t: 'goSeen', cue: 1, go: 1 });
      expect(t.toRender[1]).toMatchObject({ t: 'expectFlip', cue: 1, go: 1 });
      expect(t.flipCues()).toEqual([]);
    });

    it('only a stand-in held is not ready: the fallback is posted at the GO (D5)', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 1000) });
      t.watch();
      t.go(1);
      t.run(20);
      // the stand-in is in the slot, nothing flipped before +150
      expect(t.render.standIn(LAYER)).toBe(standInKey(fb(1)));
      expect(t.flipCues()).toEqual([]);
      expect(t.sends('job')).toHaveLength(1);
    });

    it('the armed stand-in in the slot at the GO is not "ready": the fallback goes out at the GO, nothing flips (D5)', () => {
      const t = rig({ dur: (k) => (k === pic(2) || k === fb(2) ? 1000 : 10) });
      t.watch();
      t.go(1, 2);
      t.run(100);
      expect(t.render.standIn(LAYER)).toBe(standInKey(fb(2)));
      const flips = t.flipCues().length;
      t.go(2);
      t.run(20);
      expect(t.flipCues()).toHaveLength(flips);
      expect(t.sends('job').filter((m) => jobCue(m) === 2)).toHaveLength(1);
    });

    it('picture first: the fallback is cancelled once, one flipCue, a late fallback never flips (test 6)', () => {
      const t = rig({ dur: (k) => (k.startsWith('pic|') ? 40 : 400) });
      t.watch();
      t.go(1);
      t.run(600);
      const f = t.flipCues();
      expect(f).toHaveLength(1);
      expect(f[0]!.layers).toEqual([{ layer: LAYER, key: pic(1) }]);
      const cancels = t.sends('cancel') as Extract<ToAsset, { t: 'cancel' }>[];
      expect(cancels.flatMap((c) => c.keys)).toContain(fb(1));
      expect(t.records('fbcancel')).toHaveLength(1);
    });

    it('fallback first: the picture replaces it in place while the cue is live (test 6)', () => {
      const t = rig({ dur: (k) => (k.startsWith('pic|') ? 400 : k.startsWith('si:') ? 1 : 30) });
      t.watch();
      t.go(1);
      t.run(600);
      const f = t.flipCues();
      expect(f.map((x) => x.layers[0]!.key)).toEqual([fb(1), pic(1)]);
      expect(f[1]!.fadeMs).toBe(REFRESH_FADE_MS);
      expect(f[1]!.cue).toBe(1);
    });

    it('fallback first, then a newer GO: the older picture is cancelled and never flipped (stale cue)', () => {
      const t = rig({ dur: (k) => (k.startsWith('pic|') ? 400 : 30) });
      t.watch();
      t.go(1);
      t.run(100);
      t.go(5);
      t.run(800);
      expect(t.flipCues().filter((x) => x.layers[0]!.key === pic(1))).toEqual([]);
      const cancels = (t.sends('cancel') as Extract<ToAsset, { t: 'cancel' }>[]).flatMap((c) => c.keys);
      expect(cancels).toContain(pic(1));
      expect(t.records('pcancel').map((r) => r.key)).toContain(pic(1));
    });

    it("GateFix3 (arm M reload): an upgrade of the older cue committed just before a GO is not drawn after the GO's receipt while the link plans the new state", () => {
      const t = rig({ dur: (k) => (k.startsWith('pic|') ? 60 : 20) });
      t.watch();
      t.go(5);
      // cue 5 is on screen (its fallback); then its picture lands and the link commits the upgrade flip
      let upgrade: FlipCue | undefined;
      for (let i = 0; i < 500 && !upgrade; i++) {
        t.run(1);
        upgrade = t.flipCues().find((f) => f.cue === 5 && f.layers[0]!.key === pic(5));
      }
      expect(upgrade).toBeDefined();
      const ring = () => t.render.ring.snapshot().records;
      expect(
        ring()
          .filter((r) => r.kind === 'flip')
          .map((r) => [r.cue, r.what]),
      ).toEqual([[5, 'fallback']]);
      // GO 6 reaches the link before the render worker's next frame; the link's plan of the new state (the sync
      // that sends GO 6's expectFlip) takes 20 ms here, as it does on 2 CPUs (up to 16.5 ms in the gate's rings)
      t.pl.goReceived(6);
      const goAt = t.clock.now();
      t.run(20);
      t.go(6);
      t.run(200);
      const after = ring().filter((r) => r.kind === 'flip' && r.at > goAt && r.cue !== 6);
      expect(after.map((r) => [r.cue, r.what, r.at - goAt])).toEqual([]);
      expect(ring().some((r) => r.kind === 'flip' && r.cue === 6)).toBe(true);
    });

    it("a newer GO cancels the older cue's jobs before the new cue's first job (test 7)", () => {
      const t = rig({ dur: () => 1000 });
      t.watch();
      t.go(1);
      t.run(50);
      const n = t.toAsset.length;
      t.go(2);
      const after = t.toAsset.slice(n).map((m) => m.t);
      expect(after[0]).toBe('cancel');
      // the picture in flight is cancelled; the stand-in already sits in the slot (the render releases it)
      expect((t.toAsset[n] as Extract<ToAsset, { t: 'cancel' }>).keys).toEqual([pic(1)]);
      expect(after.slice(1)).toEqual(['job', 'picture', 'standIn']);
    });

    it('a jump cancels the older armed picture before the older live one, whose cancel frees the picture slot, and before the new jobs (Q151)', () => {
      const t = rig({ dur: (k) => (k.startsWith('pic|') ? 1000 : 10) });
      t.watch();
      t.go(1, 2);
      t.run(60);
      expect((t.sends('picture') as Extract<ToAsset, { t: 'picture' }>[]).map((m) => m.job.key)).toEqual([
        pic(1),
        pic(2),
      ]);
      const n = t.toAsset.length;
      t.go(7, 8);
      const after = t.toAsset.slice(n);
      expect(after.map((m) => m.t)).toEqual(['cancel', 'cancel', 'job', 'picture', 'standIn']);
      const keys = after.slice(0, 2).map((m) => (m as Extract<ToAsset, { t: 'cancel' }>).keys);
      expect(keys[0]).toContain(pic(2));
      expect(keys[1]).toContain(pic(1));
      t.run(20);
      // The armed one never started: the new live picture is the next to run.
      expect(
        t
          .records('jobstart')
          .filter((r) => r.jobKind === 'picture')
          .map((r) => r.key),
      ).not.toContain(pic(2));
      // Next to the armed cue keeps its picture: the job is adopted, never cancelled.
      t.run(1500);
      const m = t.toAsset.length;
      t.go(8);
      const kept = t.toAsset.slice(m).filter((x) => x.t === 'cancel') as Extract<ToAsset, { t: 'cancel' }>[];
      expect(kept.flatMap((c) => c.keys)).not.toContain(pic(8));
    });

    it('nothing held at +150 but the stand-in: the stand-in flips at the give-up, recorded with its lateness (test 11)', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 1000) });
      t.watch();
      t.go(1);
      t.run(149);
      expect(t.flipCues()).toEqual([]);
      t.run(1);
      const f = t.flipCues();
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({
        at0: 150,
        layers: [{ layer: LAYER, key: standInKey(fb(1)), standIn: true }],
      });
      expect(t.records('giveup')).toEqual([
        expect.objectContaining({ cue: 1, go: 1, shown: 'standin', lateness: 0 }),
      ]);
      expect(t.records('standin')).toEqual([expect.objectContaining({ why: 'giveup', flipSeq: f[0]!.seq })]);
      // the fallback lands later and replaces the stand-in while the cue is live
      t.run(1000);
      const later = t.flipCues().slice(1);
      expect(later.length).toBeGreaterThan(0);
      expect(later.every((x) => x.layers[0]!.key === fb(1) || x.layers[0]!.key === pic(1))).toBe(true);
      expect(later[0]!.fadeMs).toBe(REFRESH_FADE_MS);
    });

    it('Q131: nothing held and no stand-in at +150: no flip, the previous slide stays, counted once', () => {
      const t = rig({ dur: () => 1000, failOf: (k) => (k.startsWith('si:') ? 'empty' : undefined) });
      t.watch();
      t.go(1);
      t.run(150);
      expect(t.flipCues()).toEqual([]);
      expect(t.pl.noStandIn).toBe(1);
      expect(t.records('giveup')).toEqual([expect.objectContaining({ shown: 'none' })]);
      expect(t.diag.join('\n')).toMatch(/previous slide stays/);
      t.run(1000);
      expect(t.pl.noStandIn).toBe(1);
      expect(t.flipCues()[0]!.layers[0]!.key).not.toBe(standInKey(fb(1)));
    });

    it('a scheduled GO (the hub at 500 ms ahead): the flip and the give-up wait for it; the wait is not hold', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 3000) });
      t.watch();
      t.run(10);
      const at = t.clock.now() + 500;
      t.go(1, undefined, { at });
      t.run(640);
      expect(t.records('giveup')).toEqual([]);
      t.run(30);
      const g = t.records('giveup');
      expect(g).toHaveLength(1);
      expect(g[0]!.lateness).toBeLessThan(16);
      const f = t.flipCues();
      expect(f).toHaveLength(1);
      // the flip waits for it: posted after the scheduled time, and nothing of cue 1 presented before it
      expect(f[0]!.at0).toBeGreaterThanOrEqual(at + 150);
      const shown = t.render.ring.snapshot().records.filter((r) => r.kind === 'flip' && r.cue === 1);
      expect(shown.length).toBeGreaterThan(0);
      for (const r of shown) expect(r.at).toBeGreaterThanOrEqual(at);
    });

    it('the give-up is checked on every message and tick: a dead timer still gives up at the first check after due', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 1000), deadTimers: true });
      t.watch();
      t.go(1);
      t.run(160);
      // frames and beats bring messages; the first check at or after 150 fired it
      const g = t.records('giveup');
      expect(g).toHaveLength(1);
      expect(g[0]!.lateness).toBeGreaterThanOrEqual(0);
      expect(g[0]!.lateness).toBeLessThan(16);
      expect(t.flipCues()).toHaveLength(1);
    });

    it("a flipAck 'missing' of the picture starts the fallback at once and keeps due (test 5)", () => {
      const t = rig({ dur: (k) => (k.startsWith('pic|') ? 5 : 1000) });
      t.watch();
      t.go(1, 2);
      t.run(300);
      t.go(2);
      const f = t.flipCues().at(-1)!;
      expect(f.layers[0]!.key).toBe(pic(2));
      expect(t.sends('job').filter((m) => jobCue(m) === 2)).toEqual([]);
      t.clock.advance(5);
      t.pl.onFlipAck({ t: 'flipAck', seq: f.seq, cue: 2, outcome: 'missing', missing: [pic(2)] });
      const jobs = t.sends('job').filter((m) => jobCue(m) === 2);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.at0).toBe(305);
    });

    it("F13: a flipAck 'missing' of the fallback held at the GO makes it a not-ready GO: expectFlip, the fallback, the live stand-in (Q119)", () => {
      // LinkCore's `held` said the slide was in the stack at the GO (an old report); at the flip the stack no longer
      // has it. The GO is then not ready: the slide's fallback alone, with no expectFlip, lands in a stack that does
      // not expect it, and with no stand-in the give-up finds nothing (arm K hook, LibreOffice hub, GO 13).
      const t = rig({ dur: (k) => (k.startsWith('pic|') ? 1000 : 5) });
      t.watch();
      t.go(1);
      t.run(100);
      t.go(2);
      t.run(100);
      // a report says cue 1's slide is held (it was drawn at its first visit); GO back to it
      t.pl.onHeld({
        t: 'pictureHeld',
        layer: LAYER,
        key: fb(1),
        at: 0,
        seq: 1,
        slot: 'stack',
        cue: 1,
        job: 0,
        what: 'fallback',
      });
      const flips = t.flipCues().length;
      t.go(1);
      const f = t.flipCues().slice(flips);
      expect(f.map((x) => x.layers[0]!.key)).toEqual([fb(1)]);
      const from = t.toRender.length;
      const fromAsset = t.toAsset.length;
      t.pl.onFlipAck({ t: 'flipAck', seq: f[0]!.seq, cue: 1, outcome: 'missing', missing: [fb(1)] });
      const after = t.toRender.slice(from);
      const ex = after.find((m) => m.t === 'expectFlip');
      expect(ex, 'an expectFlip for the slide layer').toMatchObject({ cue: 1 });
      expect((ex as { layers: { key: string }[] }).layers.map((l) => l.key)).toContain(fb(1));
      const sent = t.toAsset.slice(fromAsset);
      expect(sent.filter((m) => m.t === 'job').map(jobCue)).toEqual([1]);
      expect(
        sent.filter((m) => m.t === 'standIn').map((m) => (m as { meta: { cue: number } }).meta.cue),
      ).toEqual([1]);
    });

    it("a flipAck 'missing' on the fast path keeps the give-up due at the GO's flip + 150, not the ack + 150 (review ordering-4)", () => {
      // every message to the render worker takes 25 ms (a loaded 2-CPU machine): the 'missing' answer comes late
      const t = rig({
        dur: (k) => (k.startsWith('pic|') ? 1000 : k.startsWith('si:') ? 5 : 400),
        renderDelay: 25,
      });
      t.watch();
      t.go(1);
      t.run(600);
      t.go(2);
      t.run(600);
      // two other keys evict cue 1's slide from the render stack
      t.render.offer(LAYER, 'zz|1', t.clock.now());
      t.render.offer(LAYER, 'zz|2', t.clock.now());
      t.run(50);
      // LinkCore's `held` says cue 1's slide is held (an old report); the render stack no longer has it
      t.pl.onHeld({
        t: 'pictureHeld',
        layer: LAYER,
        key: fb(1),
        at: 0,
        seq: 1,
        slot: 'stack',
        cue: 1,
        job: 0,
        what: 'fallback',
      });
      const flips = t.flipCues().length;
      const goAt = t.clock.now();
      t.go(1);
      const f = t.flipCues().slice(flips);
      expect(f.map((x) => x.layers[0]!.key)).toEqual([fb(1)]);
      t.run(300);
      const acks = t.fromRender.filter((m) => m.t === 'flipAck' && m.seq === f[0]!.seq);
      expect(acks.map((m) => (m as { outcome: string }).outcome)).toEqual(['missing']);
      const g = t.records('giveup').filter((r) => r.cue === 1 && (r.mono as number) > goAt);
      expect(g).toHaveLength(1);
      // due = the GO's flip + 150, not the ack's receipt (GO + 25) + 150
      expect((g[0]!.mono as number) - goAt).toBe(150);
    });

    it('a hub-offset step between the link and the render worker does not delay an unscheduled flip (review ordering-3)', () => {
      // the link's offset rose by 500 ms and the render worker has not been told yet (it is sent every 500 ms)
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 30), hubSkew: 500 });
      t.watch();
      t.go(1);
      t.run(120);
      const flips = t.render.ring.snapshot().records.filter((r) => r.kind === 'flip' && r.cue === 1);
      expect(flips.length, 'cue 1 presented within 120 ms of its GO').toBeGreaterThan(0);
    });

    it('a GO to the armed cue gives up 150 ms after the GO, not after the arm (m3)', () => {
      // cue 2 is armed long before its GO; its picture and fallback take far longer than 150 ms
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 2000) });
      t.watch();
      t.go(1, 2);
      t.run(1000);
      const goAt = t.clock.now();
      t.go(2);
      t.run(300);
      const g = t.records('giveup').filter((r) => r.cue === 2);
      expect(g).toHaveLength(1);
      expect((g[0]!.mono as number) - goAt).toBe(150);
    });

    it("a flipAck 'missing' of the stand-in flips nothing more (no loop)", () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 1000) });
      t.watch();
      t.go(1);
      t.run(150);
      const f = t.flipCues();
      expect(f).toHaveLength(1);
      t.pl.onFlipAck({
        t: 'flipAck',
        seq: f[0]!.seq,
        cue: 1,
        outcome: 'missing',
        missing: [standInKey(fb(1))],
      });
      t.run(100);
      expect(t.flipCues()).toHaveLength(1);
      expect(t.pl.noStandIn).toBe(1);
    });

    it('a picture that fails: the slide is drawn live, never a loop of posts', () => {
      const t = rig({ failOf: (k) => (k.startsWith('pic|') ? 'corrupt' : undefined), dur: () => 30 });
      t.watch();
      t.go(1);
      t.run(300);
      expect(t.sends('job')).toHaveLength(1);
      expect(t.sends('picture')).toHaveLength(1);
      expect(t.flipCues().map((x) => x.layers[0]!.key)).toEqual([fb(1)]);
      expect(t.pl.hasFailed(pic(1))).toBe(true);
    });

    it("a picture the render worker did not keep (pictureGone 'refused') is not failed: the cue's GO still races for it", () => {
      // cue 2's armed picture reaches a stack that does not keep it (refused once); the link must not mark it failed,
      // or the GO to cue 2 takes the base path (the S7f failure, 3 of 6 runs, while a refusal failed the picture)
      let n = 0;
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 30),
        refuseOffer: (k) => k === pic(2) && n++ === 0,
      });
      t.watch();
      t.go(1, 2);
      t.run(400);
      expect(t.pl.hasFailed(pic(2))).toBe(false);
      const before = t.flipCues().length;
      t.go(2);
      t.run(400);
      expect(
        t
          .flipCues()
          .slice(before)
          .filter((x) => x.cue === 2).length,
        "cue 2's GO raced (a flipCue of it)",
      ).toBeGreaterThan(0);
    });

    it("an armed picture the render worker let go (pictureGone 'refused') is sent again before the GO: the GO flips the picture", () => {
      // PR 76 CI (prerender-arms "stand-in: prepared cues", cue 1 first flip 'other'): the next cue's picture reached
      // the stack while the live cue's own picture waited in its queue for its flip; the stack let it go ("the link
      // re-arms what it sees is not held") and the link never sent it again, so every GO showed the live draw first
      let n = 0;
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 30),
        refuseOffer: (k) => k === pic(2) && n++ === 0,
      });
      t.watch();
      t.go(1, 2);
      t.run(400);
      const armedSends = t
        .sends('picture')
        .filter((m) => m.t === 'picture' && m.job.key === pic(2) && m.job.role === 'armed');
      expect(armedSends.length, "cue 2's armed picture sent again after its refusal").toBe(2);
      const before = t.flipCues().length;
      t.go(2);
      t.run(400);
      const first = t
        .flipCues()
        .slice(before)
        .find((x) => x.cue === 2);
      expect(first?.layers[0]?.key, "cue 2's first flip is its prepared picture").toBe(pic(2));
    });

    it('an armed picture the render worker keeps refusing is sent again at most ARMED_RESEND_MAX times', () => {
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 30),
        refuseOffer: (k) => k === pic(2),
      });
      t.watch();
      t.go(1, 2);
      t.run(1000);
      const armedSends = t
        .sends('picture')
        .filter((m) => m.t === 'picture' && m.job.key === pic(2) && m.job.role === 'armed');
      expect(armedSends.length).toBe(1 + ARMED_RESEND_MAX);
      expect(t.pl.hasFailed(pic(2))).toBe(false);
    });

    it('O12 (F3): a picture AND its fallback fail: the stand-in flips at +150 and stays; the failed draw is counted and logged', () => {
      const t = rig({
        failOf: (k) => (k.startsWith('pic|') ? 'corrupt' : undefined),
        fallbackFails: (k) => k === fb(1),
        dur: (k) => (k.startsWith('si:') ? 5 : 30),
      });
      t.watch();
      t.go(1);
      t.run(1000);
      expect(t.pl.hasFailed(pic(1))).toBe(true);
      expect(t.pl.keeps(1, pic(1)), 'the live cue stays in the race').toBe(true);
      expect(t.flipCues().map((x) => [x.cue, x.layers[0]!.key, !!x.layers[0]!.standIn])).toEqual([
        [1, standInKey(fb(1)), true],
      ]);
      expect(t.flipCues()[0]!.at0).toBe(150);
      expect(t.pl.fallbackFailed).toBe(1);
      expect(t.diag.join('\n')).toMatch(/cue 1: its fallback draw failed \(chaos: fallback failed\)/);
      // a report of another generation or job is not this race's
      t.pl.onFallbackFailed(fb(1), 99, 1, 'x');
      expect(t.pl.fallbackFailed).toBe(1);
      // the next GO is shown as usual
      t.go(2);
      t.run(400);
      expect(t.flipCues().at(-1)).toMatchObject({ cue: 2 });
      expect(t.pl.keeps(1, pic(1))).toBe(false);
    });

    for (const ready of ['picture', 'nothing'] as const)
      it(`O13 (F5): after a render worker restart the live cue is drawn again (${ready} ready at the asset worker)`, () => {
        // 'nothing': every job of the cue takes 1 s after the restart; the stand-in (5 ms) is flipped at the
        // give-up, 150 ms after the new send (liveSince: a render restart is a first send), then the slide.
        let slow = false;
        const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : slow ? 1000 : 20) });
        t.watch();
        t.go(1, 2);
        t.run(300);
        expect(t.flipCues().at(-1)).toMatchObject({ cue: 1, layers: [{ key: pic(1) }] });
        const sends = t.toAsset.length;
        const flips = t.flipCues().length;
        slow = ready === 'nothing';
        t.restartRender();
        const resent = t.toAsset.slice(sends);
        expect(
          resent.map((m) => m.t),
          "the live cue's jobs go out again",
        ).toEqual(expect.arrayContaining(['job', 'picture', 'standIn']));
        // D4 on the new renderer: the armed cue (2) is armed only after the live cue's flip there is acked, so its
        // content never competes with the live cue's for the new stacks
        expect(
          resent.filter(
            (m) => (m.t === 'picture' && m.job.cue === 2) || (m.t === 'standIn' && m.meta.cue === 2),
          ),
          'the armed cue before the live flip',
        ).toEqual([]);
        t.run(ready === 'picture' ? 100 : 160);
        const after = t.flipCues().slice(flips);
        expect(after.length, 'a flip of the live cue after the restart').toBeGreaterThan(0);
        expect(after[0]!.cue).toBe(1);
        if (ready === 'nothing') {
          expect(after[0]!.layers[0]).toMatchObject({ key: standInKey(fb(1)), standIn: true });
          t.run(1200);
        }
        expect(t.flipCues().at(-1)!.layers[0]!.key, 'the picture again at last').toBe(pic(1));
        expect(t.restarts).toEqual([]);
      });

    it('a cue already live when first seen (restore, take-over): it gives up 150 ms after its first send (liveSince)', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 2000) });
      t.watch();
      t.run(1000);
      t.setLive(4);
      expect(t.records('go')).toEqual([expect.objectContaining({ cue: 4, go: 1, mono: 1000 })]);
      t.run(149);
      expect(t.flipCues()).toEqual([]);
      t.run(1);
      expect(t.flipCues()).toHaveLength(1);
    });

    it('a re-draw of the cue on screen never gives up to a stand-in; the old slide stays until the new one is held', () => {
      let slow = false;
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : slow ? 1000 : k.startsWith('pic|') ? 5000 : 30),
      });
      t.watch();
      t.go(1);
      t.run(300);
      expect(t.flipCues().map((x) => x.layers[0]!.key)).toEqual([fb(1)]);
      slow = true;
      const edited = { fallbackKey: `${fb(1)}e`, pictureKey: `${pic(1)}e` };
      t.edit(edited);
      t.run(900);
      // nothing flipped while the new content is drawn: no stand-in, no give-up record for the re-draw
      expect(t.flipCues()).toHaveLength(1);
      expect(t.records('giveup')).toEqual([]);
      expect(t.sends('standIn')).toHaveLength(1);
      // A B1 picture (no live set): the older key's picture job is not cancelled, as in 0.13.0 (B2's cancel of a
      // stale composite is for composites only: off is today's behaviour).
      const cancels = (t.sends('cancel') as Extract<ToAsset, { t: 'cancel' }>[]).flatMap((c) => c.keys);
      expect(cancels).not.toContain(pic(1));
      t.run(300);
      const f = t.flipCues();
      expect(f.map((x) => x.layers[0]!.key)).toEqual(
        [fb(1), edited.fallbackKey, edited.pictureKey].slice(0, f.length),
      );
      expect(f[1]).toMatchObject({ cue: 1, fadeMs: REFRESH_FADE_MS });
    });

    it('B1 (no live set): a cue passed as already on screen runs the race of 0.13.0, the same as one that is not', () => {
      const runOf = (onScreen: boolean) => {
        const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : k.startsWith('pic|') ? 400 : 30), onScreen });
        t.watch();
        t.go(1);
        t.run(1000);
        return {
          flips: t.flipCues().map((x) => x.layers[0]!.key),
          standIns: t.sends('standIn').length,
          giveups: t.records('giveup').length,
          cancels: t.sends('cancel').length,
        };
      };
      expect(runOf(true)).toEqual(runOf(false));
    });

    it('B2: a re-draw of a composite on screen cancels the older composite not held yet, and never gives up', () => {
      let slow = false;
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : slow ? 1000 : k.startsWith('pic|') ? 5000 : 30),
      });
      t.watch();
      t.go(1, undefined, { draw: composite(pic(1)) });
      t.run(300);
      expect(t.flipCues().map((x) => x.layers[0]!.key)).toEqual([fb(1)]);
      slow = true;
      const edited = { fallbackKey: `${fb(1)}e`, pictureKey: `${pic(1)}e`, draw: composite(`${pic(1)}e`) };
      t.edit(edited);
      t.run(900);
      // nothing flipped while the new content is drawn: no stand-in, no give-up record for the re-draw
      expect(t.flipCues()).toHaveLength(1);
      expect(t.records('giveup')).toEqual([]);
      expect(t.sends('standIn')).toHaveLength(1);
      // B2 deepen: the older key's picture, not held, is stale: it is cancelled at the key change (its slot freed,
      // Q151), so the new picture is not queued behind it and replaces the old slide in place.
      const cancels = (t.sends('cancel') as Extract<ToAsset, { t: 'cancel' }>[]).flatMap((c) => c.keys);
      expect(cancels).toContain(pic(1));
      t.run(6000);
      const f = t.flipCues();
      // The new picture lands last; the new live draw may land first (the fake sides) or not at all (the real ones,
      // where the picture, no longer queued behind the cancelled one, is held first and cancels it).
      expect([
        [fb(1), edited.fallbackKey, edited.pictureKey],
        [fb(1), edited.pictureKey],
      ]).toContainEqual(f.map((x) => x.layers[0]!.key));
      expect(f[1]).toMatchObject({ cue: 1, fadeMs: REFRESH_FADE_MS });
    });

    it('a duplicate GO keeps the first stamp (one go record and one dup)', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 1000) });
      t.watch();
      t.go(1);
      t.run(80);
      t.pl.goReceived(1);
      t.run(70);
      expect(t.records('go').map((r) => [r.go, r.dup ?? false])).toEqual([
        [1, false],
        [1, true],
      ]);
      expect(t.flipCues()[0]!.at0).toBe(150);
    });

    it('the armed cue is armed after the live flip is acked: expectFlip, then its stand-in and picture at R2', () => {
      const t = rig();
      t.watch();
      t.go(1, 2);
      const idx = t.toRender.findIndex((m) => m.t === 'expectFlip' && m.cue === 2);
      expect(idx).toBe(-1); // the live flip is not acked yet (D4)
      t.run(100);
      const e = t.toRender.find((m) => m.t === 'expectFlip' && m.cue === 2);
      expect(e).toMatchObject({ layers: [{ layer: LAYER, key: pic(2) }] });
      const p = t.sends('picture').find((m) => (m as Extract<ToAsset, { t: 'picture' }>).job.cue === 2);
      expect(p).toMatchObject({ job: { role: 'armed', rank: 2, go: 0 } });
    });

    it('a GO to the armed cue whose picture is still in flight promotes it by rerank, never cancel + resend (D7)', () => {
      const t = rig({ dur: (k) => (k === pic(2) ? 2000 : 10) });
      t.watch();
      t.go(1, 2);
      t.run(100);
      const before = t.sends('picture').length;
      t.go(2);
      expect(t.sends('picture')).toHaveLength(before);
      const r = t.sends('rerank') as Extract<ToAsset, { t: 'rerank' }>[];
      expect(r.flatMap((x) => x.items)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ key: pic(2), rank: RANK_LIVE_PICTURE, role: 'live', go: 2 }),
        ]),
      );
      const cancels = (t.sends('cancel') as Extract<ToAsset, { t: 'cancel' }>[]).flatMap((c) => c.keys);
      expect(cancels).not.toContain(pic(2));
    });

    it('O15 (F2): a GO reranks the armed stand-in whose job already ended (the slot refused it): no job is outstanding, no HUNG, no respawn', () => {
      // Arm H's `nonext`: cue 2 is armed with its stand-in only; the stand-in is drawn (its span ends) and the slot
      // gives it up. The GO to cue 2 reranks it live, though the worker no longer works on it; the cue's picture
      // fails, its fallback is flipped, and the stand-in key stays named live.
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 20),
        failOf: (k) => (k === pic(2) ? 'corrupt' : undefined),
        armH: { nonext: true },
      });
      t.watch(3);
      t.run(10);
      t.go(1, 2);
      let ended = false;
      for (let i = 0; i < 400 && !ended; i++) {
        t.run(1);
        ended = t.records('jobend').some((r) => r.key === standInKey(fb(2)));
      }
      expect(ended, "the armed stand-in's job ended").toBe(true);
      t.run(50);
      t.pl.onGone({
        t: 'pictureGone',
        layer: LAYER,
        key: standInKey(fb(2)),
        at: t.clock.now(),
        seq: 1e6,
        slot: 'standIn',
        why: 'evicted',
      });
      t.go(2);
      expect(t.records('rerank').map((r) => r.key)).toContain(standInKey(fb(2)));
      t.run(1500);
      expect(
        t
          .flipCues()
          .filter((f) => f.cue === 2)
          .map((f) => f.layers[0]!.key),
      ).toContain(fb(2));
      expect(t.records('stall')).toEqual([]);
      expect(t.restarts).toEqual([]);
    });

    it('F2: a GO to the armed cue whose armed picture was delivered but is not held sends the picture again live (a rerank would wait for nothing)', () => {
      let lost = 0;
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 20),
        // the armed picture of cue 2 reaches no render stack (evicted on arrival); its next delivery does
        lostOffer: (k) => k === pic(2) && lost++ === 0,
      });
      t.watch(3);
      t.run(10);
      t.go(1, 2);
      t.run(400);
      const p2 = () =>
        (t.sends('picture') as Extract<ToAsset, { t: 'picture' }>[]).filter((m) => m.job.cue === 2);
      expect(p2().map((m) => m.job.role)).toEqual(['armed']);
      expect(t.records('held').some((r) => r.key === pic(2))).toBe(false);
      t.go(2);
      expect(
        p2().map((m) => m.job.role),
        'sent again, live',
      ).toEqual(['armed', 'live']);
      const rr = (t.sends('rerank') as Extract<ToAsset, { t: 'rerank' }>[]).flatMap((r) => r.items);
      expect(rr.map((i) => i.key)).not.toContain(pic(2));
      t.run(300);
      expect(
        t
          .flipCues()
          .filter((f) => f.cue === 2)
          .map((f) => f.layers[0]!.key),
      ).toContain(pic(2));
      expect(t.restarts).toEqual([]);
    });

    it('a stalled asset worker: SILENT -> the stand-in flips (live cue not shown) and a restart of that generation', () => {
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 3000),
        blockOf: (k) => (k.startsWith('sl|') ? 10_000 : 0),
      });
      t.watch(3);
      t.run(10);
      t.go(1);
      // Q146: the verdict pings first; nothing answers, so it is confirmed PING_CONFIRM_MS later (and not before)
      for (let i = 0; i < 1000 && t.sends('ping').length === 0; i++) t.run(1);
      expect(t.sends('ping')).toEqual([expect.objectContaining({ t: 'ping', gen: 3 })]);
      expect(t.restarts).toEqual([]);
      t.run(PING_CONFIRM_MS - 1);
      expect(t.restarts).toEqual([]);
      t.run(20);
      expect(t.restarts).toEqual([3]);
      expect(t.records('ping')).toEqual([
        expect.objectContaining({ why: 'silent', gen: 3, outcome: 'confirmed', waitMs: PING_CONFIRM_MS }),
      ]);
      expect(t.records('stall')).toEqual([expect.objectContaining({ why: 'silent', gen: 3, go: 1 })]);
      expect(t.records('respawn')).toEqual([expect.objectContaining({ gen: 3 })]);
      const sentAt = t.sends('ping')[0]!.at0;
      expect(t.records('respawn')[0]!.mono - sentAt).toBeGreaterThanOrEqual(PING_CONFIRM_MS);
      // one restart per generation, however long the stall, and a GO meanwhile asks for no second one
      t.run(2000);
      t.go(2);
      t.run(600);
      expect(t.restarts).toEqual([3]);
    });

    it('Q146 (F12): a delivery delay on the asset port reads as SILENT; the ping waits, the late burst cancels it: no restart, no stall', () => {
      // Cue 1 warms the generation; cue 2's picture takes 300 ms (a live job outstanding). The asset port then
      // delivers nothing to the link for 380 ms though the worker turns (F12: 270-430 ms measured on a 2-CPU hub).
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : k === pic(2) ? 300 : 30) });
      t.watch(3);
      t.run(10);
      t.go(1);
      t.run(400);
      t.go(2);
      t.run(20);
      t.holdAsset(380);
      t.run(1200);
      expect(t.restarts).toEqual([]);
      expect(t.records('stall')).toEqual([]);
      expect(t.records('respawn')).toEqual([]);
      const pings = t.records('ping');
      // cancelled by the first message of the late burst (whatever it is: any message of the generation, Q146)
      expect(pings).toEqual([
        expect.objectContaining({
          why: 'silent',
          gen: 3,
          outcome: 'cancelled',
          by: expect.stringMatching(/^(beat|span|slice|report)$/),
        }),
      ]);
      expect(pings[0]!.waitMs).toBeGreaterThan(0);
      expect(pings[0]!.waitMs).toBeLessThan(PING_CONFIRM_MS);
      expect(t.sends('ping')).toHaveLength(1);
      expect(t.pl.stalls).toBe(0);
      // cue 2's picture still comes
      expect(t.flipCues().some((f) => f.cue === 2 && f.layers.some((l) => l.key === pic(2)))).toBe(true);
    });

    it('Q146: HUNG on a decode that never settles: the pong names the job with its stale progress, so the verdict is confirmed at +400', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 30), hangKey: pic(1) });
      t.watch(3);
      t.run(10);
      t.go(1);
      t.run(400);
      expect(t.restarts).toEqual([]);
      t.run(500);
      expect(t.restarts).toEqual([3]);
      expect(t.records('ping')).toEqual([
        expect.objectContaining({ why: 'hung', gen: 3, outcome: 'confirmed', waitMs: PING_CONFIRM_MS }),
      ]);
      expect(t.records('stall')).toEqual([expect.objectContaining({ why: 'hung', gen: 3, go: 1 })]);
    });

    it('Q146: HUNG is cancelled by a pong that names the live job running with recent progress (the link had not received it)', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 30), hangKey: pic(1) });
      t.watch(3);
      t.run(10);
      t.go(1);
      // the HUNG verdict pings (beats arrive, no progress of the started live picture)
      for (let i = 0; i < 200 && t.sends('ping').length === 0; i++) t.run(5);
      expect(t.sends('ping')).toHaveLength(1);
      const p = t.sends('ping')[0]!;
      if (p.t !== 'ping') throw new Error('not a ping');
      t.pl.onPong({
        t: 'pong',
        gen: 3,
        seq: p.seq,
        at: t.clock.now(),
        running: [{ key: pic(1), job: 0, role: 'live', lastWorkAt: t.clock.now() - 10 }],
      });
      expect(t.records('ping')).toEqual([
        expect.objectContaining({ why: 'hung', outcome: 'cancelled', by: 'pong' }),
      ]);
      t.run(300);
      expect(t.restarts).toEqual([]);
    });

    it('Q146: a pong of an older generation, or a render message, cancels nothing', () => {
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 3000),
        blockOf: (k) => (k.startsWith('sl|') ? 10_000 : 0),
      });
      t.watch(3);
      t.run(10);
      t.go(1);
      for (let i = 0; i < 200 && t.sends('ping').length === 0; i++) t.run(5);
      expect(t.sends('ping')).toHaveLength(1);
      t.pl.onPong({ t: 'pong', gen: 2, seq: 1, at: t.clock.now(), running: [] });
      t.run(450);
      expect(t.restarts).toEqual([3]);
      expect(t.records('ping')).toEqual([expect.objectContaining({ outcome: 'confirmed' })]);
    });

    it('Q139: a fresh generation is SILENT only at 400 ms until its first job ends, then at 160 ms (the stall record says which)', () => {
      // The stand-in draw of cues 1 and 2 blocks the thread 250 ms when it starts (a first draw on cold fonts): on
      // a fresh generation that is healthy (no restart); once a job of the generation ended, the same silence is
      // SILENT (160 ms, Q144) and the worker is restarted.
      // Q146: a verdict waits PING_CONFIRM_MS (400) for any message, so the warm block is 600 ms (160 + 400 < 600;
      // judged at the fresh grace it would be 400 + 400 > 600, no restart).
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 30),
        blockOf: (k) => (k === standInKey(fb(1)) ? 250 : k === standInKey(fb(2)) ? 600 : 0),
      });
      t.watch(3);
      t.run(10);
      t.go(1);
      t.run(600);
      expect(t.restarts).toEqual([]);
      expect(t.records('stall')).toEqual([]);
      expect(t.records('ping')).toEqual([]);
      // O11: the fresh gap is traced (beatgap, fresh), at least the 250 ms block
      const fresh = t.records('beatgap').filter((r) => r.fresh);
      expect(fresh.at(-1)?.gapMs).toBeGreaterThanOrEqual(250);
      expect(fresh.every((r) => r.gen === 3)).toBe(true);
      t.go(2);
      t.run(900);
      expect(t.restarts).toEqual([3]);
      expect(t.records('stall')).toEqual([
        expect.objectContaining({ why: 'silent', gen: 3, go: 2, fresh: false }),
      ]);
    });

    it('Q143: a 3840 window keeps a warm generation through a 250 ms turn (its limit is 400); a 1080 window does not', () => {
      // As the Q139 case: cue 1 warms the generation; cue 2's stand-in draw blocks the thread 250 ms.
      const at = (silentMs: number | undefined) => {
        const t = rig({
          dur: (k) => (k.startsWith('si:') ? 5 : 30),
          blockOf: (k) => (k === standInKey(fb(2)) ? 250 : 0),
          ...(silentMs !== undefined ? { silentMs } : {}),
        });
        t.watch(3);
        t.run(10);
        t.go(1);
        t.run(600);
        t.go(2);
        t.run(600);
        return t;
      };
      const k4 = at(silentLimitMs(3840, 2160));
      expect(k4.restarts).toEqual([]);
      expect(k4.records('stall')).toEqual([]);
      // no verdict at all within its 400 ms limit
      expect(k4.records('ping')).toEqual([]);
      const warm = k4.records('beatgap').filter((r) => r.fresh === false);
      expect(warm.at(-1)?.gapMs).toBeGreaterThanOrEqual(250);
      // the 1080 window reaches its verdict at 160 and pings (Q146); the draw's end (a message) cancels it
      const hd = at(undefined);
      expect(hd.records('ping')).toEqual([
        expect.objectContaining({ why: 'silent', gen: 3, outcome: 'cancelled' }),
      ]);
      expect(hd.restarts).toEqual([]);
      expect(hd.records('stall')).toEqual([]);
    });

    it('Q145: a fresh 3840 generation keeps its first draws through a 1000 ms turn (its grace is 1600); a 1080 one does not', () => {
      // As the Q139 case, on a FRESH generation: cue 1's stand-in draw blocks the thread 1000 ms when it starts.
      const at = (size: [number, number] | undefined) => {
        const t = rig({
          dur: (k) => (k.startsWith('si:') ? 5 : 30),
          blockOf: (k) => (k === standInKey(fb(1)) ? 1000 : 0),
          ...(size ? { silentMs: silentLimitMs(...size), freshMs: freshSilentLimitMs(...size) } : {}),
        });
        t.watch(3);
        t.run(10);
        t.go(1);
        t.run(1500);
        return t;
      };
      const k4 = at([3840, 2160]);
      expect(k4.restarts).toEqual([]);
      expect(k4.records('stall')).toEqual([]);
      const fresh = k4.records('beatgap').filter((r) => r.fresh);
      expect(fresh.at(-1)?.gapMs).toBeGreaterThanOrEqual(1000);
      const hd = at(undefined);
      expect(hd.restarts).toEqual([3]);
      expect(hd.records('stall')).toEqual([expect.objectContaining({ why: 'silent', gen: 3, fresh: true })]);
    });

    it('Q139: a fresh generation that never beats again is still caught, at 400 ms', () => {
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 30),
        blockOf: (k) => (k.endsWith('|s1|') ? 10_000 : 0),
      });
      t.watch(4);
      t.run(10);
      t.go(1);
      t.run(380);
      expect(t.restarts).toEqual([]);
      // Q146: then the ping waits 400 ms
      t.run(400);
      expect(t.restarts).toEqual([]);
      t.run(100);
      expect(t.restarts).toEqual([4]);
      expect(t.records('ping')).toEqual([expect.objectContaining({ why: 'silent', outcome: 'confirmed' })]);
      expect(t.records('stall')).toEqual([expect.objectContaining({ why: 'silent', gen: 4, fresh: true })]);
    });

    it('Q147: a warm gap that is one stand-in draw is traced with the draw (drawMs); one that is not stays bare', () => {
      // cue 1 warms the generation; cue 2's stand-in draw is one 120 ms turn (a 1080 window: no verdict, 120 < 160)
      const t = rig({
        dur: (k) => (k.startsWith('si:') ? 5 : 30),
        blockOf: (k) => (k === standInKey(fb(2)) ? 120 : 0),
      });
      t.watch(3);
      t.run(10);
      t.go(1);
      t.run(400);
      t.go(2);
      t.run(400);
      const warm = t.records('beatgap').filter((r) => r.fresh === false);
      const top = warm.reduce((a, r) => (r.gapMs! > a.gapMs! ? r : a));
      expect(top.gapMs).toBeGreaterThanOrEqual(120);
      expect(top.drawMs).toBeGreaterThanOrEqual(120);
      expect(top.gapMs! - top.drawMs!).toBeLessThanOrEqual(40);
      // the bare (unexplained) warm gaps stay short
      expect(Math.max(...warm.filter((r) => r.drawMs === undefined).map((r) => r.gapMs!))).toBeLessThan(120);
      // a thread stall (no draw) is a bare gap
      const u = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 30) });
      u.watch(3);
      u.run(10);
      u.go(1);
      u.run(400);
      u.asset.send({ t: 'stall', ms: 120 });
      u.run(400);
      const bare = u.records('beatgap').filter((r) => r.fresh === false && r.drawMs === undefined);
      expect(Math.max(...bare.map((r) => r.gapMs!))).toBeGreaterThanOrEqual(120);
    });

    it('O11: warm beat gaps are traced apart from fresh ones, a new record only for a longer gap', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 30) });
      t.watch(5);
      t.run(10);
      t.go(1, 2);
      t.run(400);
      const warm = t.records('beatgap').filter((r) => r.fresh === false);
      expect(warm.length).toBeGreaterThan(0);
      // each record is a new maximum of its kind and generation: of every warm gap, or (Q147) of the bare ones
      let all = 0;
      let bare = 0;
      for (const r of warm) {
        expect(r.gapMs! > all || (r.drawMs === undefined && r.gapMs! > bare), JSON.stringify(r)).toBe(true);
        all = Math.max(all, r.gapMs!);
        if (r.drawMs === undefined) bare = Math.max(bare, r.gapMs!);
      }
      expect(warm.at(-1)!.gapMs!).toBeLessThan(120);
      const n = t.records('beatgap').length;
      t.run(2000);
      // a steady beat makes no new record
      expect(t.records('beatgap').length).toBe(n);
    });

    it('an asset worker gone for good: the live cue gives up at +150 (the previous slide stays), no restart loop', () => {
      // Every job blocks the worker's thread: no fallback, no picture, no stand-in ever comes, and after the
      // respawn the new generation never beats (the Supervisor gave it up, or it never starts).
      const t = rig({ blockOf: () => 600_000 });
      t.watch(0);
      t.run(10);
      t.go(1);
      t.run(150);
      // the give-up does not wait for the watchdog: at +150 nothing is held, the previous slide stays (Q131)
      const g = t.records('giveup');
      expect(g).toEqual([expect.objectContaining({ cue: 1, shown: 'none' })]);
      expect(g[0]!.lateness).toBeLessThan(16);
      expect(t.flipCues()).toEqual([]);
      // the fresh grace (400) and the ping's wait (400, Q146)
      t.run(1000);
      expect(t.restarts).toEqual([0]);
      // the respawned generation never beats: Q139 catches it at its fresh grace (and the ping's wait), once; then
      // the respawn budget (2 per 60 s) turns pictures off for the window: no restart loop, however long
      t.watch(1);
      t.go(2);
      t.run(120_000);
      expect(t.restarts).toEqual([0, 1]);
      expect(t.records('giveup').map((r) => r.cue)).toEqual([1, 2]);
      expect(t.pl.noStandIn).toBe(2);
    });

    it("base-path content held ('other') is neither kept nor traced; kept keys stay bounded", () => {
      const t = rig();
      const held = (key: string, what: 'other' | 'picture') =>
        t.pl.onHeld({ t: 'pictureHeld', layer: 0, key, at: 0, seq: 1, slot: 'stack', cue: -1, job: 0, what });
      for (let i = 0; i < 100; i++) held(`bg|${i}`, 'other');
      expect(t.records('held')).toEqual([]);
      for (let i = 0; i < 100; i++)
        t.pl.onGone({
          t: 'pictureGone',
          layer: 0,
          key: `bg|${i}`,
          at: 0,
          seq: 2,
          slot: 'stack',
          why: 'evicted',
        });
      expect(t.records('gone')).toEqual([]);
      for (let i = 0; i < 100; i++) held(`pic|${i}`, 'picture');
      expect((t.pl as unknown as { stack: Set<string> }).stack.size).toBeLessThanOrEqual(32);
      expect((t.pl as unknown as { stack: Set<string> }).stack.has('pic|99')).toBe(true);
    });

    it("a 'gone' record carries the report's why, slot and refusal (GateFix10: which rule refused a stand-in)", () => {
      const t = rig();
      t.pl.onGone({
        t: 'pictureGone',
        layer: LAYER,
        key: 'si:sl|a|1',
        at: 0,
        seq: 1,
        slot: 'standIn',
        why: 'refused',
        refusal: 'not-owner',
      });
      t.pl.onGone({
        t: 'pictureGone',
        layer: LAYER,
        key: 'pic|b|1920',
        at: 0,
        seq: 2,
        slot: 'stack',
        why: 'evicted',
      });
      expect(t.records('gone')).toEqual([
        expect.objectContaining({ key: 'si:sl|a|1', why: 'refused', slot: 'standIn', refusal: 'not-owner' }),
        expect.objectContaining({ key: 'pic|b|1920', why: 'evicted', slot: 'stack' }),
      ]);
      expect(t.records('gone')[1]).not.toHaveProperty('refusal');
    });

    it('a 333 s arm-N cadence does not wrap: 2,222 GOs at 150 ms, dropped 0, at most 20 records a GO', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : k.startsWith('pic|') ? 120 : 60) });
      t.watch();
      t.run(10);
      for (let i = 0; i < 2222; i++) {
        // a picture service stepped forward and back over 40 slides, the next cue armed
        const cue = 1 + (i % 40);
        t.go(cue, cue + 1);
        t.run(150);
      }
      const snap = t.trace.snapshot();
      expect(snap.dropped).toBe(0);
      expect(snap.invalid).toBe(0);
      expect(snap.seq).toBeLessThan(snap.capacity / 1.5);
      expect(snap.seq / 2222).toBeLessThanOrEqual(20);
      expect(snap.records.filter((r) => r.kind === 'go')).toHaveLength(2222);
    });

    it('every record of a run satisfies TRACE_REQUIRED, and a beat is traced only as a new longest gap', () => {
      const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : k.startsWith('pic|') ? 300 : 200) });
      t.watch();
      for (let c = 1; c <= 6; c++) {
        t.go(c, c + 1);
        t.run(c % 2 ? 100 : 700);
      }
      const recs = t.records();
      expect(recs.length).toBeGreaterThan(10);
      for (const r of recs) expect(traceMissing(r), r.kind).toEqual([]);
      const seqBefore = t.trace.snapshot().seq;
      for (let i = 0; i < 1000; i++)
        t.pl.onBeat({
          t: 'beat',
          gen: 0,
          at: t.clock.now(),
          why: 'timer',
          work: 0,
          liveWork: 0,
          liveOpen: 0,
        });
      expect(t.trace.snapshot().seq).toBe(seqBefore);
    });
  },
);

/**
 * C1-int L1: the link against the REAL render side and the REAL asset queue in one process on
 * one ManualClock (the cases above run on both pairs too). These are the cases only the real pair can make red:
 * the stack's eviction rules, cross-layer cues, frame ticks and bitmap lifetimes. Run on the fakes as well, so a
 * fake that drifts from the real side shows here.
 */
describe.each<Pair>(['real', 'fake'])('B1 C1-int real pair on the %s sides', (pair) => {
  const rig = (o: Opts = {}) => rigOn({ pair, ...o });
  const ringFlips = (t: ReturnType<typeof rig>) =>
    t.render.ring.snapshot().records.filter((r) => r.kind === 'flip');
  /** The render side's flipAck outcomes that are not 'ok'. */
  const acks = (t: ReturnType<typeof rig>) =>
    t.fromRender.flatMap((m) => (m.t === 'flipAck' && m.outcome !== 'ok' ? [m.outcome] : []));

  for (const d of [0, 16, 48])
    it(`R1: an older arm that reaches the render before flipCue(N) never evicts N's target (port delay ${d} ms; m1, m2)`, () => {
      let injected = -1;
      const t = rig({
        dur: (k) => (k === pic(1) ? 40 : k.startsWith('si:') ? 5 : 1000),
        renderDelay: d,
        afterOffer: (key, offer) => {
          if (key !== pic(1) || injected >= 0) return;
          injected = t.clock.now();
          // a late arm of another cue's picture on the same layer, before the GO's flipCue is in
          offer(LAYER, pic(9), 9);
        },
      });
      t.watch();
      t.go(1);
      t.run(400);
      expect(injected, 'the arm was injected').toBeGreaterThanOrEqual(0);
      const f = ringFlips(t).filter((r) => r.cue === 1);
      // exactly one flip record for the GO, of the picture, presented within a frame of the flipCue reaching it
      expect(f).toHaveLength(1);
      expect(f[0]!.what).toBe('picture');
      expect(f[0]!.at).toBeLessThanOrEqual(injected + d + 16);
      expect(acks(t), 'no fallback started by a missing ack').toEqual([]);
      expect(t.render.held(LAYER).live).toBe(pic(1));
      // the overtaking arm was kept (queued, then promoted), not dropped
      const h = t.render.held(LAYER);
      expect([h.armed, h.queued]).toContain(pic(9));
    });

  it('R3: a two-layer cue: the next cue arming both layers between expectFlip and flipCue evicts neither (m2b)', () => {
    let injected = false;
    const t = rig({
      companion: 2,
      dur: (k) => (k === pic(1) ? 40 : k.startsWith('si:') ? 5 : 1000),
      renderDelay: 16,
      afterOffer: (key, offer) => {
        if (key !== pic(1) || injected) return;
        injected = true;
        offer(LAYER, pic(2), 2);
        offer(2, tx(2), 2);
      },
    });
    t.watch();
    t.go(1);
    t.run(400);
    expect(injected).toBe(true);
    const fc = t.flipCues().filter((m) => m.cue === 1);
    expect(fc).toHaveLength(1);
    expect(fc[0]!.layers).toEqual([
      { layer: LAYER, key: pic(1) },
      { layer: 2, key: tx(1) },
    ]);
    expect(acks(t)).toEqual([]);
    // both layers went live on the same frame: one flip record for the cue, both live keys the cue's
    expect(ringFlips(t).filter((r) => r.cue === 1)).toHaveLength(1);
    expect(t.render.held(LAYER).live).toBe(pic(1));
    expect(t.render.held(2).live).toBe(tx(1));
  });

  it('R4: a two-layer cue with only the other layer held at +150: one flipCue, stand-in on the slide layer, the held key on the other', () => {
    const t = rig({ companion: 2, dur: (k) => (k.startsWith('si:') ? 5 : 1000) });
    t.watch();
    t.go(1);
    t.run(170);
    const fc = t.flipCues().filter((m) => m.cue === 1);
    expect(fc).toHaveLength(1);
    expect(fc[0]!.layers).toEqual([
      { layer: LAYER, key: standInKey(fb(1)), standIn: true },
      { layer: 2, key: tx(1) },
    ]);
    expect(t.render.held(LAYER).live).toBe(standInKey(fb(1)));
    expect(t.render.held(2).live).toBe(tx(1));
  });

  it('R6: a give-up timer 35 ms late: the frame ticks give up at the first tick past due, lateness under a frame (m7)', () => {
    const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : 1000), timerLate: 35 });
    t.watch();
    t.go(1);
    t.run(300);
    const g = t.records('giveup');
    expect(g).toHaveLength(1);
    expect(g[0]!.lateness).toBeLessThanOrEqual(16.7);
    const f = ringFlips(t).filter((r) => r.cue === 1);
    expect(f[0]!.what).toBe('standin');
    expect(f[0]!.at).toBeLessThanOrEqual(150 + 2 * 16.7);
  });

  it('R7: syncs with the picture, the fallback and the stand-in in flight cancel nothing and send nothing twice', () => {
    const t = rig({ dur: () => 1000 });
    t.watch();
    t.go(1);
    t.run(10);
    const n = t.toAsset.length;
    t.sync();
    t.run(10);
    t.sync();
    t.sync();
    t.run(10);
    expect(t.toAsset.slice(n)).toEqual([]);
  });

  it('R9: a picture that lands just after a newer GO is never presented; its bitmap is closed (m6)', () => {
    const t = rig({ dur: (k) => (k === pic(1) ? 100 : k.startsWith('si:') ? 5 : 30) });
    t.watch();
    t.go(1);
    t.run(99);
    t.go(2);
    t.run(600);
    expect(ringFlips(t).filter((r) => r.cue === 1 && r.what === 'picture')).toEqual([]);
    const h = t.render.held(LAYER);
    expect([h.live, h.armed, h.queued]).not.toContain(pic(1));
    // the asset side: every decoded bitmap was closed or handed to the render side
    const b = t.asset.bitmaps();
    const delivered = t.records('held').filter((r) => r.what === 'picture').length;
    expect(b.created - b.closed).toBeLessThanOrEqual(delivered);
    expect(t.records('held').filter((r) => r.key === pic(1))).toEqual([]);
  });

  it('R10: 200 rapid jumps: bitmaps created == closed + at most the slots held, on both sides', () => {
    const t = rig({ dur: (k) => (k.startsWith('pic|') ? 120 : k.startsWith('si:') ? 5 : 90) });
    t.watch();
    let last = -1;
    for (let i = 0; i < 200; i++) {
      last = i % 2 === 0 ? i : 200 - i;
      t.go(last, i + 1);
      t.run(40 + (i % 5) * 30);
    }
    t.run(2000);
    const r = t.render.bitmaps();
    // live, armed and queued per layer plus the stand-in slot
    expect(r.created - r.closed).toBeLessThanOrEqual(4);
    const a = t.asset.bitmaps();
    const delivered = t.records('held').filter((x) => x.what === 'picture').length;
    expect(a.created - a.closed).toBeLessThanOrEqual(delivered);
    // the last cue ends on screen, never an older one
    expect(ringFlips(t).at(-1)!.cue).toBe(last);
  });
});

describe("B1 arm H's toggles in the race (switches.ts `?h=`)", () => {
  const armedPictures = (t: ReturnType<typeof rigOn>, cue: number) =>
    t.sends('picture').filter((m) => (m as Extract<ToAsset, { t: 'picture' }>).job.cue === cue);
  it('shipping (no toggle): no admit, the next cue armed after the live ack, its picture sent', () => {
    const t = rigOn();
    t.watch();
    t.go(1, 2);
    expect(t.toRender.filter((m) => m.t === 'expectFlip' && m.cue === 2)).toEqual([]);
    t.run(100);
    expect(t.sends('admit')).toEqual([]);
    expect(armedPictures(t, 2)).toHaveLength(1);
  });
  it('nonext: the next cue gets its expectFlip and stand-in, never a picture job', () => {
    const t = rigOn({ armH: { nonext: true } });
    t.watch();
    t.go(1, 2);
    t.run(100);
    expect(t.toRender.filter((m) => m.t === 'expectFlip' && m.cue === 2)).toHaveLength(1);
    expect(armedPictures(t, 2)).toEqual([]);
    expect(
      t.sends('standIn').filter((m) => (m as Extract<ToAsset, { t: 'standIn' }>).meta.cue === 2),
    ).toHaveLength(1);
  });
  it('order: the next cue is armed in the GO turn, before the live flip is acked', () => {
    const t = rigOn({ armH: { order: true }, dur: () => 1000 });
    t.watch();
    t.go(1, 2);
    expect(t.toRender.filter((m) => m.t === 'expectFlip' && m.cue === 2)).toHaveLength(1);
  });
  it('defer: nothing of the next cue is sent before ADMIT_WINDOW_MS after the GO, then it is armed', () => {
    const t = rigOn({ armH: { defer: true } });
    t.watch();
    t.run(10);
    t.go(1, 2);
    const nextOf = () =>
      t.toAsset.filter(
        (m) => (m.t === 'standIn' && m.meta.cue === 2) || (m.t === 'picture' && m.job.cue === 2),
      );
    t.run(ADMIT_WINDOW_MS - 2);
    expect(t.toRender.filter((m) => m.t === 'expectFlip' && m.cue === 2)).toEqual([]);
    expect(nextOf()).toEqual([]);
    t.run(5);
    expect(t.toRender.filter((m) => m.t === 'expectFlip' && m.cue === 2)).toHaveLength(1);
    expect(nextOf().map((m) => [m.t, m.at0 >= 10 + ADMIT_WINDOW_MS])).toEqual([
      ['standIn', true],
      ['picture', true],
    ]);
  });
  it('admit: every GO opens the admission window at its receipt, traced', () => {
    const t = rigOn({ armH: { admit: true } });
    t.watch();
    t.run(10);
    t.go(1, 2);
    t.run(300);
    t.go(2, 3);
    const a = t.sends('admit') as (Extract<ToAsset, { t: 'admit' }> & { at0: number })[];
    expect(a.map((m) => [m.goAt, m.windowMs, m.go])).toEqual([
      [10, ADMIT_WINDOW_MS, 1],
      [310, ADMIT_WINDOW_MS, 2],
    ]);
    expect(t.records('admit')).toHaveLength(2);
  });
});

describe('O46 (Q167): the GO counter at the link', () => {
  /** PictureLink alone, its trace stamping on a clock the test moves; the counter read at every trace record. */
  function bare() {
    let now = 100;
    const buf = new SharedArrayBuffer(GO_COUNTER_INTS * 4);
    const reader = new GoCounterReader(buf);
    const seen: [string, number, number | null][] = [];
    const trace = new LinkTrace({ now: () => now, mono: () => now }, { enabled: true, strict: true });
    const emit = trace.emit.bind(trace);
    trace.emit = (r) => {
      // what a render frame stamped just before this record would read
      seen.push([r.kind, r.go ?? 0, reader.take() ? reader.go : null]);
      const n = emit(r);
      now += 1;
      return n;
    };
    const toRender: ToRenderPicture[] = [];
    const pl = new PictureLink({
      now: () => now,
      hubNow: () => now,
      after: () => () => {},
      postRender: (m) => toRender.push(m),
      postAsset: () => {},
      sendFallback: () => {},
      held: () => false,
      flipped: () => {},
      requestSync: () => {},
      restartAsset: () => {},
      diag: () => {},
      trace,
      goCounter: new GoCounterWriter(buf),
    });
    return { pl, seen, reader, toRender };
  }

  it("is written at a GO's receipt before the receipt is stamped; a GO the state ignored and a second copy write nothing", () => {
    const t = bare();
    t.pl.goReceived(5);
    t.pl.goReceived(6);
    expect(t.seen.filter((x) => x[0] === 'go')).toEqual([
      ['go', 1, 1],
      ['go', 2, 2],
    ]);
    t.pl.goReceived(6); // a second copy of GO 6
    t.pl.goReceived(7, undefined, false); // a GO the state ignored
    expect(t.reader.take()).toBe(false);
    expect(t.toRender.filter((m) => m.t === 'goSeen').map((m) => m.t === 'goSeen' && [m.cue, m.go])).toEqual([
      [5, 1],
      [6, 2],
    ]);
  });
});
