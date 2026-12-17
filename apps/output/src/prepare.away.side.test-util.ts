import type { ImageObject, Slide } from '@ordo/domain';
import { type PictureTarget, slidePictures } from '@ordo/renderer';
import { createDecoder } from './decode.ts';
import { AwayClient, type FromPrepare } from './prepare-away.ts';

/**
 * The asset side of prepare.away.browser.test.ts (track H, H2-9, H2-10), run in a dedicated worker as the asset
 * worker is: the real prepare worker (bundled, reached through the port the page hands over) against this thread's
 * own in-thread prepare (decode.ts `createDecoder` + its `prepare`, as the asset worker's): the bytes of both, and
 * this thread's longest gap between heartbeats (a MessageChannel ping every turn) while a 3840 target is prepared
 * away, and while it is prepared here.
 */

const W = 1920;
const H = 1080;

/** A 1920 x 1080 picture of gradients and noise (no flat areas for a resampler to hide in). */
async function picture(type: 'image/png' | 'image/jpeg'): Promise<Blob> {
  const c = new OffscreenCanvas(W, H);
  const x = c.getContext('2d')!;
  const img = x.createImageData(W, H);
  let s = 12345;
  for (let i = 0; i < W * H; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    img.data[4 * i] = ((i % W) * 255) / W;
    img.data[4 * i + 1] = (Math.floor(i / W) * 255) / H;
    img.data[4 * i + 2] = s & 255;
    img.data[4 * i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return c.convertToBlob({ type, quality: 0.9 });
}

/** A full-frame image's 3840 target (scale 2), optionally cropped. */
function target(crop?: ImageObject['crop']): PictureTarget {
  const o: ImageObject = {
    id: 'i',
    type: 'image',
    mediaId: 'm',
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    fit: 'cover',
    opacity: 1,
    radius: 0,
    ...(crop ? { crop } : {}),
  };
  const s: Slide = { id: 's', objects: [o] };
  return slidePictures(s, { scale: 2 })[0]!.target!;
}

function pixels(b: ImageBitmap): Uint8ClampedArray {
  const c = new OffscreenCanvas(b.width, b.height);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(b, 0, 0);
  return x.getImageData(0, 0, b.width, b.height).data;
}

const deps = (blob: Blob) => ({
  read: async () => ({ blob, source: 'opfs' as const }),
  createImageBitmap: (...a: unknown[]) =>
    (createImageBitmap as (...b: unknown[]) => Promise<ImageBitmap>)(...a),
  ImageDecoder: typeof ImageDecoder === 'undefined' ? undefined : ImageDecoder,
});

/** The asset thread's own prepare of `t` in its bands (decode.ts `prepareSteps`), each band timed. */
async function hereSteps(blob: Blob, t: PictureTarget): Promise<{ bmp?: ImageBitmap; bands: number[] }> {
  const d = createDecoder(deps(blob));
  const src = await d.decode('h', { targets: [t] });
  const bands: number[] = [];
  try {
    const g = d.prepareSteps!(src, t);
    for (;;) {
      const t0 = performance.now();
      const r = g.next();
      bands.push(performance.now() - t0);
      if (r.done) return { ...(r.value ? { bmp: r.value } : {}), bands };
      await new Promise((ok) => setTimeout(ok, 0));
    }
  } finally {
    src.close();
  }
}

/** A 3840 canvas already touched, to time drawing a bitmap on it as a frame would. */
const frame = new OffscreenCanvas(3840, 2160);
const frameCtx = frame.getContext('2d', { willReadFrequently: true })!;
frameCtx.getImageData(0, 0, 1, 1);
function drawMs(b: ImageBitmap): number {
  const t0 = performance.now();
  frameCtx.drawImage(b, 0, 0);
  frameCtx.getImageData(0, 0, 1, 1);
  return performance.now() - t0;
}

/** The asset thread's own prepare of `t` (decode.ts with the same want, then its prepare). */
async function here(blob: Blob, t: PictureTarget): Promise<ImageBitmap | undefined> {
  const d = createDecoder(deps(blob));
  const src = await d.decode('h', { targets: [t] });
  try {
    return d.prepare(src, t);
  } finally {
    src.close();
  }
}

function start(port: MessagePort): AwayClient {
  const client = new AwayClient(port);
  port.onmessage = (e: MessageEvent<FromPrepare>) => client.onMessage(e.data);
  client.size(3840, 2160);
  return client;
}

/** This thread's longest gap between two heartbeats while `fn` runs. */
async function heartbeat<T>(fn: () => Promise<T>): Promise<{ value: T; gapMs: number; beats: number }> {
  const ch = new MessageChannel();
  let last = performance.now();
  let worst = 0;
  let beats = 0;
  let on = true;
  ch.port1.onmessage = () => {
    const t = performance.now();
    worst = Math.max(worst, t - last);
    last = t;
    beats++;
    if (on) ch.port2.postMessage(0);
  };
  ch.port2.postMessage(0);
  await new Promise((r) => setTimeout(r, 30));
  worst = 0;
  const value = await fn();
  on = false;
  return { value, gapMs: worst, beats };
}

export type BytesCase = { name: string; w: number; h: number; differing: number; awayOk: boolean };
export type BlockRun = {
  /** This thread's longest gap between heartbeats while the target was prepared away. */
  awayGapMs: number;
  awayBeats: number;
  awayOk: boolean;
  /** The same target prepared on this thread in the asset worker's bands (decode.ts `prepareSteps`): the longest band, the first. */
  hereLongestBandMs: number;
  hereFirstBandMs: number;
  /** Drawing the bitmap once onto a touched 3840 canvas (and reading a pixel back): the away one, then this thread's. */
  awayDrawMs: number;
  hereDrawMs: number;
};

async function bytes(client: AwayClient): Promise<BytesCase[]> {
  const out: BytesCase[] = [];
  for (const [name, type, crop] of [
    ['PNG', 'image/png', undefined],
    ['JPEG', 'image/jpeg', undefined],
    ['PNG cropped', 'image/png', { l: 0.1, t: 0.05, r: 0.2, b: 0.15 }],
  ] as const) {
    const blob = await picture(type);
    const t = target(crop);
    const a = await client.request(Promise.resolve(blob), t)!.done;
    const b = await here(blob, t);
    let differing = -1;
    if (a && b) {
      const pa = pixels(a);
      const pb = pixels(b);
      differing = 0;
      for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) differing++;
    }
    out.push({ name, w: t.w, h: t.h, differing, awayOk: !!a });
    a?.close();
    b?.close();
  }
  return out;
}

async function blocking(client: AwayClient, runs: number): Promise<BlockRun[]> {
  const out: BlockRun[] = [];
  const blob = await picture('image/png');
  const t = target();
  // A first request warms the worker (its module, the decoder), as a venue's first composite would not need to.
  (await client.request(Promise.resolve(blob), t)!.done)?.close();
  for (let i = 0; i < runs; i++) {
    const away = await heartbeat(() => client.request(Promise.resolve(blob), t)!.done);
    const awayDraw = away.value ? drawMs(away.value) : -1;
    away.value?.close();
    const inThread = await hereSteps(blob, t);
    const hereDraw = inThread.bmp ? drawMs(inThread.bmp) : -1;
    inThread.bmp?.close();
    out.push({
      awayGapMs: away.gapMs,
      awayBeats: away.beats,
      awayOk: !!away.value,
      hereLongestBandMs: Math.max(...inThread.bands),
      hereFirstBandMs: inThread.bands[0] ?? -1,
      awayDrawMs: awayDraw,
      hereDrawMs: hereDraw,
    });
  }
  return out;
}

/** The page's one request: the prepare worker's port and how many blocking runs; answered with both results. */
self.onmessage = async (e: MessageEvent<{ port: MessagePort; runs: number }>) => {
  try {
    const client = start(e.data.port);
    const b = await bytes(client);
    const r = await blocking(client, e.data.runs);
    self.postMessage({ bytes: b, runs: r });
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
