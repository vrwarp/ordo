/**
 * What a TV can do (docs/design/46): its browser, how fast ordo's own renderer draws slides there, and how smooth
 * movement is with and without a video. This file keeps to what a browser of 2018 knows and loads the renderer apart,
 * so that a TV that cannot run the renderer says so instead of staying dark.
 */
import type { Draw } from './draw.ts';
import { byLayers, byWebGL } from './movers.ts';

const NS = 'urn:x-cast:ordo.trial';
const KEPT = 'ordo.trial.step';
const by = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = by<HTMLCanvasElement>('canvas');
const video = by<HTMLVideoElement>('video');
const lines: string[] = [];
let now = '';
let running = '';
const minute = Number(new URLSearchParams(location.search).get('minute')) || 60_000;

type Receiver = {
  start(o: object): void;
  addEventListener(t: string, fn: () => void): void;
  addCustomMessageListener(ns: string, fn: (e?: { data?: { run?: string } }) => void): void;
  sendCustomMessage(ns: string, to: undefined, m: unknown): void;
};
type Win = {
  cast?: { framework?: { CastReceiverContext: { getInstance(): Receiver } } };
};
let tell: ((m: unknown) => void) | undefined;

function report(): void {
  by('text').textContent = lines.join('\n');
  by('doing').textContent = now ? `${now}…` : 'Done';
  try {
    tell?.({ run: running, doing: now, text: lines.join('\n') });
  } catch {
    /* no laptop is listening */
  }
}
const add = (s: string) => {
  // An endless run keeps its beginning and its last hours.
  if (lines.length > 70) lines.splice(30, 2, '  …');
  lines.push(s);
  report();
};
/** The last line, said anew. */
const mark = (s: string) => {
  lines[lines.length - 1] = s;
  report();
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ms = (n: number) => (n < 10 ? n.toFixed(1) : String(Math.round(n)));

/** One step: a failure is a result, and a step that takes the page down is named at the next start. */
async function step(name: string, fn: () => Promise<void> | void): Promise<void> {
  now = name;
  try {
    localStorage.setItem(KEPT, name);
  } catch {
    /* no storage */
  }
  report();
  // The words are on the screen before the work.
  await wait(120);
  try {
    await fn();
  } catch (e) {
    add(`${name}: FAILED, ${String((e as Error)?.message ?? e).slice(0, 160)}`);
  }
}

function environment(): void {
  const g = window as unknown as Record<string, unknown>;
  const n = navigator as unknown as Record<string, unknown>;
  add(`BROWSER ${navigator.userAgent}`);
  add(
    `screen ${innerWidth}x${innerHeight} at ${devicePixelRatio}, cores ${String(n.hardwareConcurrency)}, memory ${String(n.deviceMemory ?? '?')} GB`,
  );
  const c2 = 'CanvasRenderingContext2D' in g ? CanvasRenderingContext2D.prototype : {};
  const has: [string, boolean][] = [
    ['OffscreenCanvas', 'OffscreenCanvas' in g],
    ['canvas to worker', 'transferControlToOffscreen' in HTMLCanvasElement.prototype],
    ['createImageBitmap', 'createImageBitmap' in g],
    ['VideoFrame', 'VideoFrame' in g],
    ['WebGPU', 'gpu' in n],
    ['structuredClone', 'structuredClone' in g],
    ['findLastIndex', 'findLastIndex' in Array.prototype],
    ['letterSpacing', 'letterSpacing' in c2],
    ['roundRect', 'roundRect' in c2],
    ['filter', 'filter' in c2],
    ['FontFace', 'FontFace' in g],
    ['Cache', 'caches' in g],
    ['private files', !!(n.storage as { getDirectory?: unknown } | undefined)?.getDirectory],
    ['WebRTC', 'RTCPeerConnection' in g],
  ];
  add(
    `has: ${has
      .filter((h) => h[1])
      .map((h) => h[0])
      .join(', ')}`,
  );
  add(
    `LACKS: ${
      has
        .filter((h) => !h[1])
        .map((h) => h[0])
        .join(', ') || 'nothing asked for'
    }`,
  );
  const gl = document.createElement('canvas');
  const x = (gl.getContext('webgl2') || gl.getContext('webgl')) as WebGLRenderingContext | null;
  if (x) {
    const d = x.getExtension('WEBGL_debug_renderer_info');
    add(
      `WebGL ${'texStorage2D' in x ? 2 : 1}: ${String(x.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : x.RENDERER))}, texture ${String(x.getParameter(x.MAX_TEXTURE_SIZE))}`,
    );
    x.getExtension('WEBGL_lose_context')?.loseContext();
  } else add('WebGL: none');
  const plays = (t: string) => video.canPlayType(t) || 'no';
  add(
    `plays H.264 4.2: ${plays('video/mp4; codecs="avc1.64002A"')}, HEVC: ${plays('video/mp4; codecs="hvc1.1.6.L153.B0"')}, VP9: ${plays('video/webm; codecs="vp9"')}, AV1: ${plays('video/mp4; codecs="av01.0.08M.08"')}`,
  );
}

const heap = () => {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } })
    .memory;
  return m
    ? `script memory ${Math.round(m.usedJSHeapSize / 1e6)} of ${Math.round(m.jsHeapSizeLimit / 1e6)} MB`
    : '';
};

/** Draws for a while and says how evenly the frames came. */
function smooth(name: string, draw: (t: number) => void, forMs = 2000): Promise<void> {
  // The report is not in the picture, nor on the scales, while things move.
  by('text').style.display = 'none';
  return new Promise<void>((resolve, reject) => {
    const gaps: number[] = [];
    let first = 0;
    let last = 0;
    let work = 0;
    const q = () => video.getVideoPlaybackQuality?.() ?? { droppedVideoFrames: 0, totalVideoFrames: 0 };
    let q0 = q();
    const tick = (t: number) => {
      try {
        if (!first) {
          first = t;
          q0 = q();
        } else gaps.push(t - last);
        last = t;
        const w0 = performance.now();
        draw(t - first);
        work += performance.now() - w0;
      } catch (e) {
        reject(e as Error);
        return;
      }
      if (t - first < forMs) {
        requestAnimationFrame(tick);
        return;
      }
      const late = gaps.filter((g) => g > 25).length;
      const q1 = q();
      const shown = q1.totalVideoFrames - q0.totalVideoFrames;
      add(
        `  ${name}: ${Math.round((gaps.length * 1000) / (last - first))} fps, late ${Math.round((late * 100) / gaps.length)} %, worst ${ms(Math.max(...gaps))} ms, script ${ms(work / gaps.length)} ms` +
          (video.paused ? '' : `; video lost ${q1.droppedVideoFrames - q0.droppedVideoFrames}/${shown}`),
      );
      resolve();
    };
    requestAnimationFrame(tick);
  }).finally(() => {
    by('text').style.display = '';
  });
}

function size(w: number): CanvasRenderingContext2D {
  canvas.width = w;
  canvas.height = Math.round((w * 9) / 16);
  const c = canvas.getContext('2d')!;
  c.clearRect(0, 0, canvas.width, canvas.height);
  return c;
}

async function play(): Promise<void> {
  if (!video.src) video.src = '../clip.mp4';
  let late = 0;
  try {
    await Promise.race([
      video.play(),
      new Promise((_, no) => {
        late = window.setTimeout(() => no(new Error('the video did not start')), 15_000);
      }),
    ]);
  } finally {
    clearTimeout(late);
  }
  await wait(1500);
}

function stopVideo(): void {
  video.pause();
  video.removeAttribute('src');
  video.load();
}

/** How much the TV holds: fresh, over a playing video, or after a long deck. It ends when the TV gives up. */
async function memory(what: string): Promise<void> {
  const tools = { add, mark, wait, size, play, stopVideo, heap, minute };
  let m: typeof import('./memory.ts') | undefined;
  await step('Loading ordo’s renderer', async () => {
    m = await import('./memory.ts');
  });
  if (!m) return;
  const { ENOUGH_MB, fill, longDeck } = m;
  const endless = (
    {
      endless: 'all',
      slides: 'slides',
      videos: 'videos',
      small: 'small',
      large: 'large',
      freed: 'freed',
      words: 'words',
    } as const
  )[what];
  if (endless) return step(`An endless deck (${endless})`, () => longDeck(tools, endless));
  if (what === 'deck') {
    await step('A long deck', () => longDeck(tools));
    await wait(3000);
  }
  if (what === 'video') await step('Starting a video', play);
  const title = {
    deck: 'FILLING THE TV after the deck',
    video: 'FILLING THE TV with a 1080p60 video playing',
  }[what];
  await step('Filling the TV', async () => {
    await fill(tools, title ?? 'FILLING THE TV', title ? ENOUGH_MB : undefined);
  });
}

async function run(what: string): Promise<void> {
  let before: string | null = null;
  try {
    before = localStorage.getItem(KEPT);
  } catch {
    /* no storage */
  }
  if (before) add(`THE LAST TRY STOPPED AT: ${before}`);
  await step('Looking at the browser', environment);
  if (what === 'speed') await speed();
  else await memory(what);
  stopVideo();
  size(1);
  if (heap()) add(heap());
  add('END');
  now = '';
  try {
    localStorage.removeItem(KEPT);
  } catch {
    /* no storage */
  }
  report();
}

async function speed(): Promise<void> {
  let d: Draw | undefined;
  await step('Loading ordo’s renderer', async () => {
    const t0 = performance.now();
    d = await import('./draw.ts');
    add(`renderer loaded in ${ms(performance.now() - t0)} ms`);
  });

  if (d) {
    const { SLIDES, drawTimes } = d;
    for (const w of [1280]) {
      add(`DRAWING A SLIDE at ${w} (first, then usual)`);
      for (const s of SLIDES)
        await step(`Drawing: ${s.name} at ${w}`, async () => {
          const r = await drawTimes(s.slide, w, (b) => {
            const c = size(w);
            c.drawImage(b, 0, 0);
          });
          add(`  ${s.name}: ${ms(r.first)} ms, ${ms(r.usual)} ms`);
        });
    }
    add(heap());
  }

  const piece = document.createElement('canvas');
  piece.width = 384;
  piece.height = 120;
  const g = piece.getContext('2d')!;
  g.fillStyle = '#e8b04a';
  g.fillRect(0, 0, piece.width, piece.height);
  g.fillStyle = '#111';
  g.font = '72px sans-serif';
  g.fillText('Hallelujah', 18, 84);

  for (const withVideo of [false, true]) {
    add(withVideo ? 'MOVING OVER A 1080p60 VIDEO' : 'MOVING');
    if (withVideo)
      await step('Starting a video', async () => {
        size(1);
        await play();
      });
    // The last slide drawn is out of the way.
    size(1);
    // What the TV's own refresh allows: nothing below can be faster.
    await step('Nothing at all', () => smooth('nothing moves', () => {}));
    if (!d) continue;
    const { makeMoves } = d;
    const all = async (how: string, list: { name: string; draw(t: number): void }[]) => {
      for (const m of list) {
        now = `${how}: ${m.name}`;
        by('doing').textContent = now;
        await smooth(m.name, m.draw);
      }
    };
    await step('Moving things', async () => {
      const moves = await makeMoves(1280, withVideo);
      try {
        add(' browser layers');
        const layers = byLayers(piece, moves.slides);
        try {
          await all('Layers', layers.list);
        } finally {
          layers.close();
        }
        for (const w of [1920, 1280]) {
          add(` WebGL at ${w}`);
          const gl = byWebGL(w, piece, moves.slides);
          try {
            await all('WebGL', gl.list);
          } finally {
            gl.close();
          }
        }
        add(' 2D canvas at 1280');
        const c = size(1280);
        await all(
          '2D canvas',
          moves.list.map((m) => ({ name: m.name, draw: (t: number) => m.draw(c, t) })),
        );
        size(1);
      } finally {
        moves.close();
      }
    });
  }
  if (!video.paused)
    await step('A video drawn into the canvas', async () => {
      const c = size(1920);
      add('A VIDEO DRAWN INTO THE CANVAS');
      await smooth('at 1920', () => c.drawImage(video, 0, 0, canvas.width, canvas.height));
    });
}

/** Once in a page's life: what one test leaves would weigh on the next. */
function begin(what: string | undefined): void {
  if (running) report();
  if (!what || running) return;
  running = what;
  void run(what);
}

by('doing').textContent = 'Waiting for the laptop…';
const fw = (window as unknown as Win).cast?.framework;
if (fw && /CrKey/.test(navigator.userAgent)) {
  const c = fw.CastReceiverContext.getInstance();
  tell = (m) => c.sendCustomMessage(NS, undefined, m);
  // A laptop that comes later hears what there is so far.
  c.addEventListener('senderconnected', () => begin(undefined));
  c.addCustomMessageListener(NS, (e) => begin(e?.data?.run));
  c.start({ disableIdleTimeout: true, skipPlayersLoad: true, customNamespaces: { [NS]: 'JSON' } });
} else begin(new URLSearchParams(location.search).get('run') ?? 'speed');
