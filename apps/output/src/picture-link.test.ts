import type { ToAsset } from '@ordo/renderer/messages.ts';
import { describe, expect, it } from 'vitest';
import { REFRESH_FADE_MS } from './late.ts';
import { LinkTrace } from './link-trace.ts';
import {
  type FlipCue,
  type LinkTraceRecord,
  RANK_LIVE_FALLBACK,
  RANK_LIVE_PICTURE,
  type ToRenderPicture,
  standInKey,
  traceMissing,
} from './picture-contract.ts';
import {
  type AssetIn,
  type FailOf,
  FakeAssetSide,
  FakeRenderSide,
  ManualClock,
  fallbackJob,
} from './picture-fakes.test-util.ts';
import { PictureLink, type PicturedSlide } from './picture-link.ts';

const LAYER = 1;
/** The cue of a `{t:'job'}` send (a slide job's cueIndex). */
const jobCue = (m: unknown) => (m as { job: { cueIndex?: number } }).job.cueIndex;
const fb = (cue: number) => `sl|m|sig|${cue}|s${cue}|`;
const pic = (cue: number) => `pic|${'a'.repeat(60)}${cue}`;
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
  deadTimers?: boolean;
};

/** PictureLink wired to the contract fakes on one ManualClock; a frame every 16 ms; every message routed. */
function rig(o: Opts = {}) {
  const clock = new ManualClock();
  const asset = new FakeAssetSide({
    clock,
    // A stand-in is one slice (at most SLICE_CAP_MS): a longer one would block the fake's thread.
    durationOf: (k) => (k.startsWith('si:') ? Math.min(40, o.dur?.(k) ?? 5) : (o.dur?.(k) ?? 20)),
    failOf: o.failOf,
    blockOf: o.blockOf,
  });
  const render = new FakeRenderSide();
  const toRender: (ToRenderPicture & { at0: number })[] = [];
  const toAsset: (ToAsset & { at0: number })[] = [];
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
    hubNow: () => clock.now(),
    after: (ms, fn) => (o.deadTimers ? () => {} : clock.after(ms, fn)),
    postRender: (m) => {
      toRender.push({ ...m, at0: clock.now() });
      render.send(m, clock.now());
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
    restartAsset: (gen) => restarts.push(gen),
    diag: (l) => diag.push(l),
    trace,
  });
  let live: PicturedSlide | undefined;
  let armed: PicturedSlide | undefined;
  const pump = () => {
    for (let i = 0; i < 4; i++) {
      for (const m of asset.take()) {
        const now = clock.now();
        if (m.t === 'picture') {
          if (m.outcome === 'delivered')
            render.offer(m.layer, m.key, now, { what: 'picture', job: m.job, cue: cueOf.get(m.key) ?? -1 });
          pl.onReport(m);
        } else if (m.t === 'standIn') {
          if (m.outcome === 'delivered')
            render.offer(m.layer, m.key, now, { standIn: { cue: m.cue }, what: 'standin', job: m.job });
          pl.onStandIn(m);
        } else if (m.t === 'done') {
          render.offer(m.layer, m.key, now, { what: 'fallback', job: m.job, cue: cueOf.get(m.key) ?? -1 });
          pl.onFallbackDone(m.key, m.gen, m.job);
        } else if (m.t === 'beat') pl.onBeat(m);
        else if (m.t === 'span') pl.onSpan(m);
        pl.check();
      }
      for (const m of render.take()) {
        if (m.t === 'flipAck') pl.onFlipAck(m);
        else if (m.t === 'pictureHeld') pl.onHeld(m);
        else if (m.t === 'pictureGone') pl.onGone(m);
        pl.check();
      }
    }
  };
  const sync = () => {
    if (live) pl.live(live);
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
    restarts,
    diag,
    run,
    /** A GO to `cue` (stamped in the handler), its state applied (a sync), the next cue armed if given. */
    go(cue: number, next?: number, o: Partial<PicturedSlide> = {}) {
      pl.goReceived(cue);
      live = slide(cue, o);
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
    watch(gen = 0) {
      pl.onAssetGen(gen);
      sync();
    },
    flipCues: () => toRender.filter((m): m is FlipCue & { at0: number } => m.t === 'flipCue'),
    sends: (t: string) => toAsset.filter((m) => m.t === t),
    records: (kind?: string): LinkTraceRecord[] =>
      trace.snapshot().records.filter((r) => kind === undefined || r.kind === kind),
  };
}

describe('B1 picture race on the contract fakes (guidance 59; plan C1 tests)', () => {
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
    // D4: the expectFlip goes out before the stand-in job (the slot refuses an unexpected cue)
    expect(t.toRender[0]).toMatchObject({ t: 'expectFlip', cue: 1, go: 1 });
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
    expect(f[0]!.at).toBeGreaterThanOrEqual(at);
    expect(f[0]!.at0).toBeGreaterThanOrEqual(at + 150);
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

  it('a re-draw of the cue on screen never gives up to a stand-in; the old slide stays until the new one is held (guidance 64 C6)', () => {
    let slow = false;
    const t = rig({ dur: (k) => (k.startsWith('si:') ? 5 : slow ? 1000 : k.startsWith('pic|') ? 5000 : 30) });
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
    t.run(300);
    const f = t.flipCues();
    expect(f.map((x) => x.layers[0]!.key)).toEqual(
      [fb(1), edited.fallbackKey, edited.pictureKey].slice(0, f.length),
    );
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

  it('a stalled asset worker: SILENT -> the stand-in flips (live cue not shown) and a restart of that generation', () => {
    const t = rig({
      dur: (k) => (k.startsWith('si:') ? 5 : 3000),
      blockOf: (k) => (k.startsWith('sl|') ? 10_000 : 0),
    });
    t.watch(3);
    t.run(10);
    t.go(1);
    t.run(600);
    expect(t.restarts).toEqual([3]);
    expect(t.records('stall')).toEqual([expect.objectContaining({ why: 'silent', gen: 3, go: 1 })]);
    expect(t.records('respawn')).toEqual([expect.objectContaining({ gen: 3 })]);
    // one restart per generation, however long the stall, and a GO meanwhile asks for no second one
    t.run(2000);
    t.go(2);
    t.run(600);
    expect(t.restarts).toEqual([3]);
  });

  it('an asset worker gone for good: the live cue gives up at +150 (the previous slide stays), no restart loop (guidance 61 T7)', () => {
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
    t.run(600);
    expect(t.restarts).toEqual([0]);
    // the respawned generation never beats: it is never judged, so never restarted again, however long
    t.watch(1);
    t.go(2);
    t.run(120_000);
    expect(t.restarts).toEqual([0]);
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

  it('a 333 s arm-N cadence does not wrap: 2,222 GOs at 150 ms, dropped 0, at most 20 records a GO (guidance 62)', () => {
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

  it('every record of a run satisfies TRACE_REQUIRED, and beats are never traced', () => {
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
      t.pl.onBeat({ t: 'beat', gen: 0, at: t.clock.now(), why: 'timer', work: 0, liveWork: 0, liveOpen: 0 });
    expect(t.trace.snapshot().seq).toBe(seqBefore);
  });
});
