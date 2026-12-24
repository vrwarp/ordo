import {
  type AssetBeat,
  type AssetPong,
  HEARTBEAT_MS,
  type JobSpan,
  monoNow,
  type PictureJob,
  type PictureReport,
  RANK_LIVE_PICTURE,
  RANK_NEXT_PICTURE,
  SLICE_CAP_MS,
  STANDIN_KEY_PREFIX,
} from './picture-contract.ts';
import { type HeardBy, initial, judge, pingOutcome, step, type WatchdogState } from './watchdog.ts';

/**
 * Headless Chromium side of picture.workers.browser.test.ts (B1 C1-int L2): the REAL asset
 * worker (bundled) on its own thread, this page playing the link: it sends `watch` and picture jobs over a real
 * MessagePort, reads the real beats, spans and reports, and feeds them to the PURE watchdog module (watchdog.ts) on
 * the link's own cadence (one judgement every HEARTBEAT_MS while a live job is outstanding), as picture-link.ts does;
 * a verdict posts a real `ping` and waits for its outcome (Q146), as the link does.
 * The pictures are 1920x1080 noise PNGs made here and written to the worker's OPFS cache (`ordo-cache/<hash>`), so
 * the decode is real and not trivially cheap.
 *
 * Asserted by the node side: ORDER and COUNTS only (milliseconds are printed): the unit suite runs unlocked on a
 * shared machine, so a millisecond bound here would be the flaky test nobody may loosen.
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
  verdicts: Verdict[] = [];
  /** Q146: the pongs of this generation. */
  readonly pongs: AssetPong[] = [];
  private pingSeq = 0;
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
    // Q146: any message of the generation is heard by a waiting ping, as picture-link.ts feeds it.
    const heard: Record<string, HeardBy> = {
      beat: 'beat',
      pong: 'pong',
      span: 'span',
      slice: 'slice',
      picture: 'report',
    };
    if (heard[m.t] && (m as { gen?: number }).gen === this.gen) {
      if (m.t === 'pong') {
        const p = m as AssetPong;
        this.pongs.push(p);
        this.ws = step(this.ws, { e: 'pong', gen: p.gen, seq: p.seq, at: p.at, running: p.running });
      }
      this.ws = step(this.ws, { e: 'heard', gen: this.gen, what: heard[m.t]! });
    }
    if (m.t === 'beat') {
      const b = m as AssetBeat;
      if (b.gen === this.gen)
        this.ws = step(this.ws, { e: 'beat', gen: b.gen, at: b.at, liveWork: b.liveWork });
    } else if (m.t === 'span') {
      const s = m as JobSpan;
      if (s.gen !== this.gen) return;
      if (s.role === 'live') this.ws = step(this.ws, { e: 'liveWork', gen: s.gen, at: s.at });
      // O15: a job counts for HUNG only while the worker runs it, as picture-link.ts feeds it.
      if (s.phase === 'start') this.ws = step(this.ws, { e: 'jobStart', key: s.key, gen: s.gen, now: rx });
      if (s.phase === 'end') this.ws = step(this.ws, { e: 'jobStop', key: s.key, gen: s.gen, at: rx });
      // Q139: the generation is warm from its first job end (not a cancel), as picture-link.ts feeds it.
      if (s.phase === 'end' && !s.cancelled) this.ws = step(this.ws, { e: 'jobEnd', gen: s.gen, at: s.at });
      if (s.phase === 'end') this.liveEnd(s.key);
    } else if (m.t === 'picture') {
      const p = m as PictureReport;
      if (p.gen === this.gen) {
        this.ws = step(this.ws, { e: 'jobEnd', gen: p.gen, at: rx });
        this.ws = step(this.ws, { e: 'jobStop', key: p.key, gen: p.gen, at: rx });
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
    if (this.ws.ping) {
      // Q146: the verdict waits for its ping's outcome.
      const o = pingOutcome(this.ws, now);
      if (o.outcome === 'wait') return;
      const v = this.verdicts.at(-1)!;
      v.ping = o.outcome;
      v.pingWaitMs = now - this.ws.ping.sentAt;
      this.ws = step(this.ws, { e: 'pingEnd', now, cancelled: o.outcome === 'cancelled' });
      // A respawn would follow a confirmed verdict: the rig forgets the live jobs so one stall is one verdict.
      if (o.outcome === 'confirmed') for (const k of [...this.live.keys()]) this.liveEnd(k);
      return;
    }
    let j = judge(this.ws, { now, linkGapMs: now - this.lastTurn, deferred: false, liveCueShown: false });
    if (j.action === 'recheck')
      j = judge(j.state, { now: monoNow(), linkGapMs: 0, deferred: true, liveCueShown: false });
    if (j.verdict === 'silent' || j.verdict === 'hung') {
      this.verdicts.push({ verdict: j.verdict, at: now, forMs: j.forMs, ping: 'wait' });
      const seq = ++this.pingSeq;
      this.ws = step(this.ws, { e: 'ping', why: j.verdict, seq, now });
      this.link.postMessage({ t: 'ping', gen: this.gen, seq });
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

  /**
   * The worker's test-mode chaos hooks, applied before this resolves: the worker answers a `bitmapCounts` sent after
   * them on the same port (its messages are handled in order), so a job posted on the link port after this sees them.
   */
  async chaos(hooks: { pictureDelay: { ms: number; stage: 'decode' | 'run' | 'deliver' } }): Promise<void> {
    const id = 1e6 + Math.floor(Math.random() * 1e6);
    const answered = new Promise<void>((resolve) => {
      const on = (e: MessageEvent<{ t?: string; id?: number }>) => {
        if (e.data?.t !== 'bitmapCounts' || e.data.id !== id) return;
        this.worker.removeEventListener('message', on);
        resolve();
      };
      this.worker.addEventListener('message', on);
    });
    this.worker.postMessage({ t: 'chaos', ...hooks });
    this.worker.postMessage({ t: 'bitmapCounts', id });
    await answered;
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
  cancelled: {
    reports: number;
    spanEnd: { cancelled: boolean } | null;
    rendered: number;
    /** The job's hold (the chaos hook) and when the cancel was sent after its span start: the cancel came mid-job. */
    holdMs: number;
    sentAfterStartMs: number;
  };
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
  verdicts: Verdict[];
  lastProgressAt: number;
  lastBeatAt: number;
};

export type RenderResult = {
  ready: boolean;
  /** expectFlip(A), then later arms of other cues on A's layer: A's flip acks ok and presents. */
  protectedAck: string;
  protectedPresented: boolean;
  /** Keys reported gone while A was protected. */
  goneWhileProtected: string[];
  /** An unprotected key evicted by later offers, then flipped: acks missing, naming it. */
  evicted: string | null;
  evictedAck: { outcome: string; missing: string[] } | null;
  /** A key never offered, flipped: acks missing. */
  neverAck: { outcome: string; missing: string[] } | null;
  /** Clock: every pictureHeld `at` (render monoNow) against the page's send and receipt (page monoNow). */
  clock: { n: number; maxBeforeSendMs: number; maxAfterRxMs: number; minLagMs: number };
  /** The ring's flip of A against the flipCue's send (ms, page clock). */
  flipAfterSendMs: number;
};

/** The render worker's `bitmapCounts` answer (test mode). */
export type RenderCounts = {
  counts: { created: number; received: number; closed: number; transferred: number };
  held: number;
  /** close-016 leak: the Canvas 2D GPU assist's own bitmaps (GPU copies, fence crops), counted in `counts` too. */
  gpu?: { copies: number; crops: number };
};

export type PrescaleResult = {
  ready: boolean;
  /** The counters before the offers (all 0) and once both are held. */
  before: RenderCounts | null;
  after: RenderCounts | null;
  /** The picture's flipCue ack and whether its flip presented (ring). */
  ack: string;
  presented: boolean;
};

export type NarrowResult = {
  /** The asset worker's report of the picture job ('delivered': decoded and sent to the render port). */
  report: string | null;
  /** The render worker's answers for the picture's key: held and gone (with its reason). */
  held: number;
  gone: string[];
  /** The picture's flipCue ack and whether its flip presented (ring). */
  ack: string;
  presented: boolean;
};

export type TerminateResult = {
  /** Picture jobs whose decode had started when the asset worker was terminated. */
  started: number;
  /** Their keys the render worker reported held / gone after the terminate (each at most once). */
  held: string[];
  gone: string[];
  /** The render worker answered a ring request after the terminate (it is alive). */
  renderAlive: boolean;
  /** A held key flips ok; a key that never arrived acks missing. */
  heldAck: string | null;
  lostAck: string | null;
  /** pictureHeld reports per key (never more than one). */
  maxHeldPerKey: number;
};

/** A verdict of the L2 rig and its ping's outcome (Q146): 'wait' until the outcome is taken. */
export type Verdict = { verdict: string; at: number; forMs: number; ping: string; pingWaitMs?: number };

export type NeverSettlesResult = {
  verdicts: Verdict[];
  /** Q146: per pong of the generation, its `at` less the hung job's `lastWorkAt` (the job named running). */
  pongAges: number[];
  /** Beats of the generation after the job started (the thread kept turning while the decode waited). */
  beatsAfterStart: number;
  reports: number;
  spanEnds: number;
};

/** The render worker on its own thread with a canvas from this page (Canvas 2D), a link port and an asset port. */
class RenderRig {
  readonly worker: Worker;
  readonly link: MessagePort;
  readonly asset: MessagePort;
  readonly fromLink: { m: { t: string; [k: string]: unknown }; rx: number }[] = [];
  private seq = 0;

  constructor(
    url: string,
    assetEnd?: MessagePort,
    size: { width: number; height: number; testPixel?: boolean } = { width: 1920, height: 1080 },
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    document.body.appendChild(canvas);
    const off = canvas.transferControlToOffscreen();
    this.worker = new Worker(url);
    const l = new MessageChannel();
    const a = new MessageChannel();
    this.link = l.port1;
    this.asset = a.port1;
    this.worker.postMessage(
      {
        t: 'init',
        canvas: off,
        width: size.width,
        height: size.height,
        // Test mode: the worker's bitmap counters are installed (bitmap-count.ts).
        testPixel: size.testPixel === true,
        forceCanvas2d: true,
        clear: [0, 0, 0, 1],
        clockOffset: 0,
      },
      [off],
    );
    const assetPort = assetEnd ?? a.port2;
    this.worker.postMessage({ t: 'ports', asset: assetPort, link: l.port2 }, [assetPort, l.port2]);
    this.link.onmessage = (e: MessageEvent<{ t: string }>) =>
      this.fromLink.push({ m: e.data, rx: monoNow() });
    // Lifecycle ('ready', 'fatal') goes to the main thread (and to the link port once attached).
    this.worker.onmessage = (e: MessageEvent<{ t?: string }>) => {
      if (e.data?.t === 'ready' || e.data?.t === 'fatal') this.main.push(String(e.data.t));
      if (e.data?.t === 'bitmapCounts') this.counts.push(e.data as unknown as RenderCounts);
    };
  }

  readonly main: string[] = [];
  readonly counts: RenderCounts[] = [];

  /** The worker's bitmap counters (test mode) and the bitmaps its stacks and slots hold. */
  async bitmapCounts(): Promise<RenderCounts | null> {
    const before = this.counts.length;
    this.worker.postMessage({ t: 'bitmapCounts', id: before + 1 });
    return (await this.until(() => this.counts.length > before, 3000)) ? this.counts.at(-1)! : null;
  }

  of(t: string): { m: { t: string; [k: string]: unknown }; rx: number }[] {
    return this.fromLink.filter((x) => x.m.t === t);
  }

  /**
   * A 1920x1080 opaque picture bitmap offered on `layer` as cue `cue`'s picture (the asset worker's message); with
   * `o.scale` its composite scale (a wider window), with `o.standIn` as the cue's stand-in (not opaque).
   */
  async offer(
    layer: number,
    key: string,
    cue: number,
    o: { scale?: number; standIn?: boolean } = {},
  ): Promise<number> {
    const c = new OffscreenCanvas(1920, 1080);
    const x = c.getContext('2d')!;
    x.fillStyle = `rgb(${(cue * 40) % 255}, 80, 120)`;
    x.fillRect(0, 0, 1920, 1080);
    const bitmap = await createImageBitmap(c);
    const at = monoNow();
    this.asset.postMessage(
      {
        t: 'content',
        layer,
        key,
        kind: 1,
        bitmap,
        cueIndex: cue,
        job: cue,
        gen: 0,
        ...(o.standIn ? { what: 'standin', standIn: { cue } } : { what: 'picture', opaque: true }),
        ...(o.scale !== undefined ? { scale: o.scale } : {}),
      },
      [bitmap],
    );
    return at;
  }

  expectFlip(layer: number, key: string, cue: number, go: number): void {
    this.link.postMessage({ t: 'expectFlip', layers: [{ layer, key }], cue, go });
  }

  /** flipCue; returns its seq and the page time it was sent. */
  flipCue(layer: number, key: string, cue: number, go: number): { seq: number; at: number } {
    const seq = ++this.seq;
    const at = monoNow();
    this.link.postMessage({ t: 'flipCue', layers: [{ layer, key }], at, fadeMs: 0, cue, seq, go });
    return { seq, at };
  }

  ack(seq: number): { outcome: string; missing: string[] } | null {
    const a = this.of('flipAck').find((x) => x.m.seq === seq);
    return a ? { outcome: String(a.m.outcome), missing: (a.m.missing as string[] | undefined) ?? [] } : null;
  }

  async ring(): Promise<{ records: { kind: string; cue: number; at: number }[] } | null> {
    const before = this.of('ring').length;
    this.link.postMessage({ t: 'ring' });
    const end = performance.now() + 3000;
    while (performance.now() < end) {
      if (this.of('ring').length > before)
        return this.of('ring').at(-1)!.m.ring as { records: { kind: string; cue: number; at: number }[] };
      await sleep(10);
    }
    return null;
  }

  async until(pred: () => boolean, ms: number): Promise<boolean> {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      if (pred()) return true;
      await sleep(10);
    }
    return pred();
  }

  stop(): void {
    this.worker.terminate();
  }
}

async function picturesIn(n: number, base: number): Promise<string[]> {
  const hashes: string[] = [];
  for (let i = 0; i < n; i++) {
    const hash = `l2${String(base + i).padStart(6, '0')}`;
    await putOpfs(hash, await noisePng(base + i + 1));
    hashes.push(hash);
  }
  return hashes;
}

/** The conformance case's hold of its cancelled job, after its start (the cancel must arrive within it). */
const CANCEL_HOLD_MS = 1500;

const api = {
  /**
   * Conformance subset on the real asset worker (order and counts): no beats or spans before `watch`; beats carry
   * the watch generation; a picture is reported delivered, its span ends and its bitmap reaches the render port; a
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
      // The report, the span end and the bitmap are three messages on two ports: the worker posts the bitmap, then the
      // report, then the span end (picture-decode.ts `end`), and this page may poll between any two of them. Wait for
      // all three (O55: waiting for two and reading the third failed 2 of 70 runs).
      await rig.until(
        () =>
          rig.reports(k1).length > 0 &&
          rig.spans(k1).some((s) => s.phase === 'end') &&
          rig.rendered.some((r) => r.key === k1),
        10_000,
      );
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
      // Cancel mid-job: the job starts (its span start), is held CANCEL_HOLD_MS (the chaos hook's 'run' stage), then
      // decodes for real. The cancel is sent at its span start's receipt, so it reaches the worker while the job runs
      // (O55: without the hold a small decode often ended before the cancel arrived, and was rightly delivered and
      // reported; 1 of 70 runs). When the cancel was sent is returned and asserted under the hold.
      await rig.chaos({ pictureDelay: { ms: CANCEL_HOLD_MS, stage: 'run' } });
      const k2 = rig.picture(2, h2!, 'live');
      await rig.until(() => rig.spans(k2).some((s) => s.phase === 'start'), 10_000);
      const start2 = rig.spans(k2).find((s) => s.phase === 'start');
      const sentAt = monoNow();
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
          holdMs: CANCEL_HOLD_MS,
          sentAfterStartMs: start2 ? sentAt - start2.at : Number.NaN,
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

const renderApi = {
  /**
   * The render worker's half of the conformance subset (order and counts): expectFlip keeps the cue's target while
   * later arms of other cues arrive on its layer, and its flipCue acks ok and presents; an unprotected key evicted
   * by later offers acks `missing` naming it; a key never offered acks `missing`. Plus the render clock: every
   * pictureHeld `at` lies between the page's send and its receipt.
   */
  async render(url: string): Promise<RenderResult> {
    const r = new RenderRig(url);
    try {
      const ready = await r.until(() => r.main.includes('ready'), 10_000);
      const sends = new Map<string, number>();
      const A = 'pic|l2a|1920';
      r.expectFlip(1, A, 5, 1);
      sends.set(A, await r.offer(1, A, 5));
      for (let c = 6; c <= 9; c++) {
        const k = `pic|l2n${c}|1920`;
        sends.set(k, await r.offer(1, k, c));
      }
      await r.until(() => r.of('pictureHeld').some((x) => x.m.key === A), 3000);
      await sleep(200);
      const goneWhileProtected = r.of('pictureGone').map((x) => String(x.m.key));
      const fA = r.flipCue(1, A, 5, 1);
      await r.until(() => r.ack(fA.seq) !== null, 3000);
      await sleep(300);
      const ring1 = await r.ring();
      const flipA = ring1?.records.find((x) => x.kind === 'flip' && x.cue === 5);
      // An unprotected key: offered, then pushed out by later offers (no expectFlip names it).
      const X = 'pic|l2x|1920';
      sends.set(X, await r.offer(1, X, 20));
      let evicted: string | null = null;
      for (let c = 21; c <= 28 && !evicted; c++) {
        const k = `pic|l2e${c}|1920`;
        sends.set(k, await r.offer(1, k, c));
        await sleep(50);
        if (r.of('pictureGone').some((x) => x.m.key === X && x.m.why === 'evicted')) evicted = X;
      }
      let evictedAck: RenderResult['evictedAck'] = null;
      if (evicted) {
        const f = r.flipCue(1, X, 20, 2);
        await r.until(() => r.ack(f.seq) !== null, 3000);
        evictedAck = r.ack(f.seq);
      }
      const fN = r.flipCue(1, 'pic|l2never|1920', 30, 3);
      await r.until(() => r.ack(fN.seq) !== null, 3000);
      const lags: number[] = [];
      let maxBefore = 0;
      let maxAfter = 0;
      for (const h of r.of('pictureHeld')) {
        const sent = sends.get(String(h.m.key));
        if (sent === undefined) continue;
        const at = Number(h.m.at);
        maxBefore = Math.max(maxBefore, sent - at);
        maxAfter = Math.max(maxAfter, at - h.rx);
        lags.push(h.rx - at);
      }
      return {
        ready,
        protectedAck: r.ack(fA.seq)?.outcome ?? 'none',
        protectedPresented: !!flipA,
        goneWhileProtected,
        evicted,
        evictedAck,
        neverAck: r.ack(fN.seq),
        clock: {
          n: lags.length,
          maxBeforeSendMs: maxBefore,
          maxAfterRxMs: maxAfter,
          minLagMs: Math.min(...lags),
        },
        flipAfterSendMs: flipA ? flipA.at - fA.at : Number.NaN,
      };
    } finally {
      r.stop();
    }
  },

  /**
   * O28 (Q158): on a 3840x2160 window the render worker scales a 1920 picture and a 1920 stand-in (content `scale` 2)
   * to the window once, when it receives them: each makes one bitmap (created) and closes the one received, so its
   * counters read received 2, created 2, closed 2, and it holds 2. The picture then flips and presents. (Without the
   * scale-once step the compositor upscales every frame: nothing created, nothing closed.)
   */
  async prescale(url: string): Promise<PrescaleResult> {
    const r = new RenderRig(url, undefined, { width: 3840, height: 2160, testPixel: true });
    try {
      const ready = await r.until(() => r.main.includes('ready'), 10_000);
      const before = await r.bitmapCounts();
      const A = 'pic|l2s|1920';
      const S = `${STANDIN_KEY_PREFIX}sl|l2s`;
      r.expectFlip(1, A, 5, 1);
      await r.offer(1, A, 5, { scale: 2 });
      await r.offer(1, S, 5, { scale: 2, standIn: true });
      await r.until(() => [A, S].every((k) => r.of('pictureHeld').some((x) => x.m.key === k)), 5000);
      const after = await r.bitmapCounts();
      const f = r.flipCue(1, A, 5, 1);
      await r.until(() => r.ack(f.seq) !== null, 3000);
      await sleep(300);
      const ring = await r.ring();
      return {
        ready,
        before,
        after,
        ack: r.ack(f.seq)?.outcome ?? 'none',
        presented: !!ring?.records.some((x) => x.kind === 'flip' && x.cue === 5),
      };
    } finally {
      r.stop();
    }
  },

  /**
   * Review recheck-1 (performance-1's fix site): the REAL asset worker decodes a 1920x1080 picture for a 1680x944
   * window (the aspect check accepts it: 1080 x 1680/1920 is 945, one pixel off) and sends it to the REAL render
   * worker on a 1680x944 canvas, which refuses a bitmap that does not fit its frame (pictureFits, half a pixel). The
   * picture must be held, not gone, and its flip must ack ok and present. Decoded at round(1080 x 1680/1920) = 945
   * rows (the old proportional resize), it is refused: pictureGone 'refused', the flip acks missing.
   */
  async narrow(assetUrl: string, renderUrl: string): Promise<NarrowResult> {
    const W = 1680;
    const H = 944;
    const [hash] = await picturesIn(1, 600);
    const ar = new MessageChannel();
    const r = new RenderRig(renderUrl, ar.port2, { width: W, height: H });
    const asset = new Worker(assetUrl);
    const l = new MessageChannel();
    const reports: PictureReport[] = [];
    l.port1.onmessage = (e: MessageEvent<Msg>) => {
      if (e.data.t === 'picture') reports.push(e.data as PictureReport);
    };
    asset.postMessage({ t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1', testMode: true });
    asset.postMessage({ t: 'ports', render: ar.port1, link: l.port2 }, [ar.port1, l.port2]);
    try {
      await r.until(() => r.main.includes('ready'), 10_000);
      l.port1.postMessage({ t: 'watch', gen: 13, beatMs: HEARTBEAT_MS, sliceMs: SLICE_CAP_MS });
      const key = `pic|${hash}|1920`;
      const job: PictureJob = {
        kind: 'picture',
        layer: 1,
        key,
        hash: hash!,
        w: 1920,
        h: 1080,
        cue: 60,
        role: 'live',
        rank: RANK_LIVE_PICTURE,
        gen: 13,
        job: 60,
        go: 1,
      };
      r.expectFlip(1, key, 60, 1);
      l.port1.postMessage({ t: 'picture', job });
      const mine = (t: string) => r.of(t).filter((x) => x.m.key === key);
      await r.until(() => mine('pictureHeld').length + mine('pictureGone').length > 0, 10_000);
      await sleep(100);
      const f = r.flipCue(1, key, 60, 1);
      await r.until(() => r.ack(f.seq) !== null, 3000);
      await sleep(300);
      const ring = await r.ring();
      const rep = reports.find((x) => x.key === key);
      return {
        report: rep ? `${rep.outcome}${rep.error ? `: ${rep.error}` : ''}` : null,
        held: mine('pictureHeld').length,
        gone: mine('pictureGone').map((x) => String(x.m.why)),
        ack: r.ack(f.seq)?.outcome ?? 'none',
        presented: !!ring?.records.some((x) => x.kind === 'flip' && x.cue === 60),
      };
    } finally {
      asset.terminate();
      r.stop();
    }
  },

  /**
   * Bitmap accounting across a terminate: the REAL asset worker sends its pictures straight to the REAL render
   * worker; two picture jobs are sent and the asset worker is terminated as soon as both decodes started. The render
   * worker must stay alive, report each key at most once, flip a held one ok and answer `missing` for one that never
   * arrived. Printed: started, held, gone.
   */
  async terminate(assetUrl: string, renderUrl: string): Promise<TerminateResult> {
    const [h1, h2] = await picturesIn(2, 400);
    const ar = new MessageChannel();
    const r = new RenderRig(renderUrl, ar.port2);
    const asset = new Worker(assetUrl);
    const l = new MessageChannel();
    const spans: JobSpan[] = [];
    l.port1.onmessage = (e: MessageEvent<Msg>) => {
      if (e.data.t === 'span') spans.push(e.data as JobSpan);
    };
    asset.postMessage({
      t: 'init',
      width: 1920,
      height: 1080,
      token: '',
      apiPrefix: '/api/v1',
      testMode: true,
    });
    asset.postMessage({ t: 'ports', render: ar.port1, link: l.port2 }, [ar.port1, l.port2]);
    try {
      await r.until(() => r.main.includes('ready'), 10_000);
      l.port1.postMessage({ t: 'watch', gen: 9, beatMs: HEARTBEAT_MS, sliceMs: SLICE_CAP_MS });
      const keys = [h1!, h2!].map((hash, i) => {
        const key = `pic|${hash}|1920`;
        const job: PictureJob = {
          kind: 'picture',
          layer: 1,
          key,
          hash,
          w: 1920,
          h: 1080,
          cue: 40 + i,
          role: i === 0 ? 'live' : 'armed',
          rank: i === 0 ? RANK_LIVE_PICTURE : RANK_NEXT_PICTURE,
          gen: 9,
          job: 40 + i,
          go: i === 0 ? 1 : 0,
        };
        l.port1.postMessage({ t: 'picture', job });
        return key;
      });
      const startedBoth = await r.until(
        () => keys.every((k) => spans.some((x) => x.key === k && x.phase === 'start')),
        10_000,
      );
      asset.terminate();
      await sleep(1000);
      const renderAlive = (await r.ring()) !== null;
      const held = r
        .of('pictureHeld')
        .map((x) => String(x.m.key))
        .filter((k) => keys.includes(k));
      const gone = r
        .of('pictureGone')
        .map((x) => String(x.m.key))
        .filter((k) => keys.includes(k));
      const perKey = keys.map((k) => held.filter((x) => x === k).length);
      let heldAck: string | null = null;
      let lostAck: string | null = null;
      const heldKey = keys.find((k) => held.includes(k) && !gone.includes(k));
      const lostKey = keys.find((k) => !held.includes(k));
      if (heldKey) {
        const f = r.flipCue(1, heldKey, 40 + keys.indexOf(heldKey), 1);
        await r.until(() => r.ack(f.seq) !== null, 3000);
        heldAck = r.ack(f.seq)?.outcome ?? null;
      }
      if (lostKey) {
        const f = r.flipCue(1, lostKey, 40 + keys.indexOf(lostKey), 2);
        await r.until(() => r.ack(f.seq) !== null, 3000);
        lostAck = r.ack(f.seq)?.outcome ?? null;
      }
      return {
        started: startedBoth
          ? 2
          : keys.filter((k) => spans.some((x) => x.key === k && x.phase === 'start')).length,
        held,
        gone,
        renderAlive,
        heldAck,
        lostAck,
        maxHeldPerKey: Math.max(...perKey),
      };
    } finally {
      asset.terminate();
      r.stop();
    }
  },

  /**
   * A decode that never settles (the chaos hook holds the decode 30 s, longer than the test): the asset thread keeps
   * beating while only awaiting, so SILENT never fires; HUNG (no progress of the live job, O4) fires once.
   */
  async neverSettles(url: string): Promise<NeverSettlesResult> {
    const [h] = await picturesIn(1, 500);
    const rig = new Rig(url, 11);
    try {
      // 'run': the decode has started (its span start), then never settles (O15: a job not started is not counted).
      rig.worker.postMessage({ t: 'chaos', pictureDelay: { ms: 30_000, stage: 'run' } });
      rig.watch();
      await rig.until(() => rig.beats().length > 0, 5000);
      const t0 = monoNow();
      const k = rig.picture(50, h!, 'live');
      await sleep(1500);
      return {
        verdicts: rig.verdicts,
        pongAges: rig.pongs.flatMap((p) =>
          p.running.filter((r) => r.key === k).map((r) => p.at - r.lastWorkAt),
        ),
        beatsAfterStart: rig.beats().filter((b) => b.at > t0).length,
        reports: rig.reports(k).length,
        spanEnds: rig.spans(k).filter((x) => x.phase === 'end').length,
      };
    } finally {
      rig.stop();
    }
  },
};

(window as unknown as { __l2: typeof api & typeof renderApi }).__l2 = { ...api, ...renderApi };
