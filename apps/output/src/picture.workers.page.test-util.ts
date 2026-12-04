import {
  type AssetBeat,
  HEARTBEAT_MS,
  type JobSpan,
  monoNow,
  type PictureJob,
  type PictureReport,
  RANK_LIVE_PICTURE,
  RANK_NEXT_PICTURE,
  SLICE_CAP_MS,
} from './picture-contract.ts';
import { initial, judge, step, type WatchdogState } from './watchdog.ts';

/**
 * Headless Chromium side of picture.workers.browser.test.ts (B1 C1-int L2, guidance 23 step 2): the REAL asset
 * worker (bundled) on its own thread, this page playing the link: it sends `watch` and picture jobs over a real
 * MessagePort, reads the real beats, spans and reports, and feeds them to the PURE watchdog module (watchdog.ts) on
 * the link's own cadence (one judgement every HEARTBEAT_MS while a live job is outstanding), as picture-link.ts does.
 * The pictures are 1920x1080 noise PNGs made here and written to the worker's OPFS cache (`ordo-cache/<hash>`), so
 * the decode is real and not trivially cheap.
 *
 * Asserted by the node side: ORDER and COUNTS only (milliseconds are printed): the unit suite runs unlocked on a
 * shared machine, so a millisecond bound here would be the flaky test nobody may loosen (guidance 23).
 */

type Msg = PictureReport | AssetBeat | JobSpan | { t: string; [k: string]: unknown };
export type Ev = { m: Msg; rx: number };

/** A 1920x1080 noise PNG (opaque): a real, not trivially cheap, decode. */
async function noisePng(seed: number): Promise<Blob> {
  const w = 1920;
  const h = 1080;
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d')!;
  const img = x.createImageData(w, h);
  let s = seed * 2654435761;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 1103515245 + 12345) >>> 0;
    img.data[i] = s >>> 24;
    img.data[i + 1] = (s >>> 16) & 255;
    img.data[i + 2] = (s >>> 8) & 255;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}

async function putOpfs(hash: string, blob: Blob): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('ordo-cache', { create: true });
  const fh = await dir.getFileHandle(hash, { create: true });
  const w = await fh.createWritable();
  await w.write(blob);
  await w.close();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The asset worker with a link port and a render port, as host.ts wires it (test mode). */
class Rig {
  readonly worker: Worker;
  readonly events: Ev[] = [];
  /** Bitmaps that reached the "render" end. */
  readonly rendered: { key: string; rx: number }[] = [];
  private link: MessagePort;
  private render: MessagePort;
  ws: WatchdogState;
  verdicts: { verdict: string; at: number; forMs: number }[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private live = new Map<string, number>();
  private lastTurn = monoNow();

  readonly gen: number;

  constructor(url: string, gen: number) {
    this.gen = gen;
    this.worker = new Worker(url);
    const l = new MessageChannel();
    const r = new MessageChannel();
    this.link = l.port1;
    this.render = r.port1;
    this.worker.postMessage({
      t: 'init',
      width: 1920,
      height: 1080,
      token: '',
      apiPrefix: '/api/v1',
      testMode: true,
    });
    this.worker.postMessage({ t: 'ports', render: r.port2, link: l.port2 }, [r.port2, l.port2]);
    this.ws = step(initial(gen), { e: 'watch', gen });
    this.link.onmessage = (e: MessageEvent<Msg>) => this.onLink(e.data);
    this.render.onmessage = (e: MessageEvent<{ t: string; key?: string; bitmap?: ImageBitmap }>) => {
      const m = e.data;
      if (m.bitmap) {
        this.rendered.push({ key: m.key ?? '', rx: monoNow() });
        m.bitmap.close();
      }
    };
  }

  private onLink(m: Msg): void {
    const rx = monoNow();
    this.lastTurn = rx;
    this.events.push({ m, rx });
    if (m.t === 'beat') {
      const b = m as AssetBeat;
      if (b.gen === this.gen)
        this.ws = step(this.ws, { e: 'beat', gen: b.gen, at: b.at, liveWork: b.liveWork });
    } else if (m.t === 'span') {
      const s = m as JobSpan;
      if (s.gen !== this.gen) return;
      if (s.role === 'live') this.ws = step(this.ws, { e: 'liveWork', gen: s.gen, at: s.at });
      // Q139: the generation is warm from its first job end (not a cancel), as picture-link.ts feeds it.
      if (s.phase === 'end' && !s.cancelled) this.ws = step(this.ws, { e: 'jobEnd', gen: s.gen, at: s.at });
      if (s.phase === 'end') this.liveEnd(s.key);
    } else if (m.t === 'picture') {
      const p = m as PictureReport;
      if (p.gen === this.gen) {
        this.ws = step(this.ws, { e: 'jobEnd', gen: p.gen, at: rx });
        this.liveEnd(p.key);
      }
    }
  }

  private liveEnd(key: string): void {
    if (!this.live.has(key)) return;
    this.live.delete(key);
    this.ws = step(this.ws, { e: 'liveEnd', key, gen: this.gen, at: monoNow() });
  }

  watch(): void {
    this.link.postMessage({ t: 'watch', gen: this.gen, beatMs: HEARTBEAT_MS, sliceMs: SLICE_CAP_MS });
    // The link's judgement cadence (picture-link.ts scheduleWatch/watchTick), deferral included.
    this.timer = setInterval(() => this.tick(), HEARTBEAT_MS);
  }

  private tick(): void {
    if (this.ws.live.length === 0) return;
    const now = monoNow();
    let j = judge(this.ws, { now, linkGapMs: now - this.lastTurn, deferred: false, liveCueShown: false });
    if (j.action === 'recheck')
      j = judge(j.state, { now: monoNow(), linkGapMs: 0, deferred: true, liveCueShown: false });
    this.ws = j.state;
    if (j.verdict === 'silent' || j.verdict === 'hung') {
      this.verdicts.push({ verdict: j.verdict, at: now, forMs: j.forMs });
      // A respawn would follow here: the rig forgets the live jobs so one stall is one verdict.
      for (const k of [...this.live.keys()]) this.liveEnd(k);
    }
  }

  picture(job: number, hash: string, role: 'live' | 'armed'): string {
    const key = `pic|${hash}|1920`;
    const j: PictureJob = {
      kind: 'picture',
      layer: 1,
      key,
      hash,
      w: 1920,
      h: 1080,
      cue: job,
      role,
      rank: role === 'live' ? RANK_LIVE_PICTURE : RANK_NEXT_PICTURE,
      gen: this.gen,
      job,
      go: role === 'live' ? job : 0,
    };
    if (role === 'live') {
      this.live.set(key, job);
      this.ws = step(this.ws, { e: 'liveStart', key, now: monoNow() });
    }
    this.link.postMessage({ t: 'picture', job: j });
    return key;
  }

  cancel(keys: string[]): void {
    this.link.postMessage({ t: 'cancel', keys });
  }

  stall(ms: number): void {
    this.worker.postMessage({ t: 'stall', ms });
  }

  /** Resolves when `pred` holds over the events, or after `ms`. */
  async until(pred: () => boolean, ms: number): Promise<boolean> {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      if (pred()) return true;
      await sleep(10);
    }
    return pred();
  }

  reports(key?: string): PictureReport[] {
    return this.events
      .map((e) => e.m)
      .filter((m): m is PictureReport => m.t === 'picture' && (key === undefined || m.key === key));
  }

  spans(key?: string): JobSpan[] {
    return this.events
      .map((e) => e.m)
      .filter((m): m is JobSpan => m.t === 'span' && (key === undefined || m.key === key));
  }

  beats(): (AssetBeat & { rx: number })[] {
    return this.events.filter((e) => e.m.t === 'beat').map((e) => ({ ...(e.m as AssetBeat), rx: e.rx }));
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.worker.terminate();
  }
}

export type ConformanceResult = {
  beatsBeforeWatch: number;
  spansBeforeWatch: number;
  beatGens: number[];
  delivered: { reportRx: number; spanEndAt: number; decodeEndAt: number; renderedRx: number } | null;
  cancelled: { reports: number; spanEnd: { cancelled: boolean } | null; rendered: number };
  clock: { beats: number; minLagMs: number; maxNegativeMs: number };
};

export type ColdResult = {
  jobs: number;
  delivered: number;
  verdicts: number;
  wallMs: number[];
  longestGapMs: number;
};

export type HangResult = {
  verdicts: { verdict: string; at: number; forMs: number }[];
  lastProgressAt: number;
  lastBeatAt: number;
};

async function picturesIn(n: number, base: number): Promise<string[]> {
  const hashes: string[] = [];
  for (let i = 0; i < n; i++) {
    const hash = `l2${String(base + i).padStart(6, '0')}`;
    await putOpfs(hash, await noisePng(base + i + 1));
    hashes.push(hash);
  }
  return hashes;
}

const api = {
  /**
   * Conformance subset on the real asset worker (order and counts): no beats or spans before `watch`; beats carry
   * the watch generation; a picture's report comes after its span end and its bitmap reaches the render port; a
   * job cancelled mid-decode never reports and never reaches the render port, its span ends `cancelled`. Plus the
   * clock check: a beat's `at` (the worker's monoNow) against its receipt here (the page's monoNow).
   */
  async conformance(url: string): Promise<ConformanceResult> {
    const [h1, h2] = await picturesIn(2, 100);
    const rig = new Rig(url, 3);
    try {
      await sleep(300); // a worker that beats unasked would show it here
      const beatsBeforeWatch = rig.beats().length;
      const spansBeforeWatch = rig.spans().length;
      rig.watch();
      const k1 = rig.picture(1, h1!, 'live');
      await rig.until(() => rig.reports(k1).length > 0 && rig.rendered.some((r) => r.key === k1), 10_000);
      const rep = rig.events.find((e) => e.m.t === 'picture' && (e.m as PictureReport).key === k1);
      const end = rig.spans(k1).find((s) => s.phase === 'end');
      const rend = rig.rendered.find((r) => r.key === k1);
      const r1 = rep?.m as PictureReport | undefined;
      const delivered =
        rep && end && rend && r1?.outcome === 'delivered'
          ? {
              reportRx: rep.rx,
              spanEndAt: end.at,
              decodeEndAt: r1.decodeEndAt ?? Number.NaN,
              renderedRx: rend.rx,
            }
          : null;
      // Cancel mid-decode: wait for its span start, then cancel at once.
      const k2 = rig.picture(2, h2!, 'live');
      await rig.until(() => rig.spans(k2).some((s) => s.phase === 'start'), 10_000);
      rig.cancel([k2]);
      await rig.until(() => rig.spans(k2).some((s) => s.phase === 'end'), 10_000);
      await sleep(500);
      const e2 = rig.spans(k2).find((s) => s.phase === 'end');
      const beats = rig.beats();
      const lags = beats.map((b) => b.rx - b.at);
      return {
        beatsBeforeWatch,
        spansBeforeWatch,
        beatGens: [...new Set(beats.map((b) => b.gen))],
        delivered,
        cancelled: {
          reports: rig.reports(k2).length,
          spanEnd: e2 ? { cancelled: e2.cancelled === true } : null,
          rendered: rig.rendered.filter((r) => r.key === k2).length,
        },
        clock: {
          beats: beats.length,
          minLagMs: Math.min(...lags),
          maxNegativeMs: Math.max(0, ...lags.map((l) => -l)),
        },
      };
    } finally {
      rig.stop();
    }
  },

  /**
   * Cold decodes must not restart (Q128 a): `n` live picture jobs, sequential, each a real decode; the real beats
   * and spans go through the pure watchdog on the link's cadence. Returned: the verdict count (asserted 0), the
   * job walls and the longest gap between progress events (printed).
   */
  async cold(url: string, n: number): Promise<ColdResult> {
    const hashes = await picturesIn(n, 200);
    const rig = new Rig(url, 5);
    try {
      rig.watch();
      await rig.until(() => rig.beats().length > 0, 5000);
      const wallMs: number[] = [];
      let delivered = 0;
      for (let i = 0; i < n; i++) {
        const t0 = monoNow();
        const k = rig.picture(10 + i, hashes[i]!, 'live');
        await rig.until(() => rig.reports(k).length > 0, 15_000);
        wallMs.push(monoNow() - t0);
        if (rig.reports(k)[0]?.outcome === 'delivered') delivered++;
      }
      const progress = rig.events
        .filter(
          (e) =>
            e.m.t === 'span' ||
            e.m.t === 'picture' ||
            (e.m.t === 'beat' && (e.m as AssetBeat).why === 'work'),
        )
        .map((e) => e.rx);
      let longestGapMs = 0;
      for (let i = 1; i < progress.length; i++)
        longestGapMs = Math.max(longestGapMs, progress[i]! - progress[i - 1]!);
      return { jobs: n, delivered, verdicts: rig.verdicts.length, wallMs, longestGapMs };
    } finally {
      rig.stop();
    }
  },

  /** A real hang must be seen: the thread blocked for `ms` while a live job is outstanding. */
  async hang(url: string, ms: number): Promise<HangResult> {
    const [h] = await picturesIn(1, 300);
    const rig = new Rig(url, 7);
    try {
      rig.watch();
      await rig.until(() => rig.beats().length > 0, 5000);
      rig.stall(ms);
      rig.picture(30, h!, 'live');
      await sleep(ms + 1500);
      const before = (at: number) => rig.events.filter((e) => e.rx <= at);
      const firstVerdict = rig.verdicts[0]?.at ?? Number.POSITIVE_INFINITY;
      const prior = before(firstVerdict);
      const lastProgressAt = Math.max(
        0,
        ...prior
          .filter(
            (e) =>
              e.m.t === 'span' ||
              e.m.t === 'picture' ||
              (e.m.t === 'beat' && (e.m as AssetBeat).why === 'work'),
          )
          .map((e) => e.rx),
      );
      const lastBeatAt = Math.max(
        0,
        ...prior.filter((e) => e.m.t === 'beat').map((e) => (e.m as AssetBeat).at),
      );
      return { verdicts: rig.verdicts, lastProgressAt, lastBeatAt };
    } finally {
      rig.stop();
    }
  },
};

(window as unknown as { __l2: typeof api }).__l2 = api;
