import { DEFAULT_LYRIC_STYLE, LOOK_MAIN, type Slide, type TextStyle } from '@ordo/domain';
import {
  type AssetJob,
  type FromAsset,
  type PictureTarget,
  pictureTarget,
  preparePicture,
  preparePictureSteps,
} from '@ordo/renderer';
import { type ImageDecoderCtor, createDecoder } from './decode.ts';

/**
 * Headless Chromium side of asset.lanes.browser.test.ts (design/27 §7.5):
 *
 * - `__lanes.props`: the real asset worker (bundled) at 4K, its pictures in OPFS. A heavy slide (two large
 *   photos and text) is sent, and a props job a few milliseconds later, as the link sends one 150 ms before
 *   its second. Each props bitmap must reach the "renderer" (a port here) within that lead plus one frame,
 *   while the slide is still decoding and preparing. Reported: when each arrived, and the lane timings.
 * - `__lanes.geometry`: the crop-aware decode against the whole-file decode for targets that cover, crop
 *   and contain, with coloured markers whose centroids must land in the same place; and banded preparation
 *   against one pass, which must be identical byte for byte, masked and mirrored pictures included (M6 merge
 *   review: their mask is cut once, without a band's clip); a turned masked one is reported with its
 *   premultiplied difference (Chromium anti-aliases a turned picture's own edge differently under a clip).
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A photo-like JPEG: gradients, discs, text and noise, with 64 px colour markers centred at `markers`. */
async function photo(w: number, h: number, markers: [number, number][] = []): Promise<Blob> {
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#203060');
  g.addColorStop(0.5, '#b08050');
  g.addColorStop(1, '#407060');
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);
  for (let i = 0; i < 500; i++) {
    x.fillStyle = `hsla(${(i * 37) % 360},60%,${35 + (i % 4) * 8}%,0.35)`;
    x.beginPath();
    x.arc((i * 7919) % w, (i * 104729) % h, 8 + (i % 40) * 7, 0, 7);
    x.fill();
  }
  x.font = `${Math.round(w / 70)}px sans-serif`;
  x.fillStyle = '#eee';
  for (let i = 0; i < 30; i++)
    x.fillText('Amazing grace, how sweet the sound', (i * 997) % (w / 2), ((i + 1) * h) / 31);
  const n = x.getImageData(0, 0, Math.min(w, 1024), Math.min(h, 1024));
  for (let i = 0; i < n.data.length; i += 4) {
    const v = ((i * 2654435761) >>> 24) / 255 - 0.5;
    n.data[i]! += v * 24;
    n.data[i + 1]! += v * 24;
    n.data[i + 2]! += v * 24;
  }
  for (let yy = 0; yy < h; yy += 1024) for (let xx = 0; xx < w; xx += 1024) x.putImageData(n, xx, yy);
  const colours = ['#ff0000', '#00ff00', '#0000ff', '#ff00ff'];
  markers.forEach(([mx, my], i) => {
    x.fillStyle = colours[i % 4]!;
    x.fillRect(mx - 32, my - 32, 64, 64);
  });
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
}

async function putOpfs(hash: string, blob: Blob): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('ordo-cache', { create: true });
  const fh = await dir.getFileHandle(hash, { create: true });
  const w = await fh.createWritable();
  await w.write(blob);
  await w.close();
}

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const style: TextStyle = { ...DEFAULT_LYRIC_STYLE, fontSizePx: 72, padding: 0, valign: 'top' };

function heavySlide(key: string): AssetJob {
  const slide: Slide = {
    id: key,
    objects: [
      {
        id: 'a',
        type: 'image',
        box: box(0, 0, 1920, 1080),
        mediaId: 'big',
        fit: 'cover',
        opacity: 1,
        radius: 0,
      },
      {
        id: 'b',
        type: 'image',
        box: box(960, 0, 960, 1080),
        mediaId: 'side',
        fit: 'cover',
        opacity: 1,
        radius: 0,
      },
      {
        id: 't',
        type: 'text',
        box: box(100, 700, 1720, 300),
        text: 'Amazing grace, how sweet the sound\nThat saved a wretch like me',
        style,
        opacity: 1,
      },
    ],
  };
  return {
    kind: 'slide',
    layer: 1,
    key,
    cueIndex: 1,
    slide,
    isSong: false,
    look: LOOK_MAIN,
    images: { big: 'big-photo', side: 'side-photo' },
  };
}

function propsJob(key: string, text: string): AssetJob {
  return {
    kind: 'props',
    layer: 4,
    key,
    model: { key, items: [{ id: 'clock', text, style, box: box(1500, 40, 380, 100) }], empty: false },
    look: LOOK_MAIN,
    images: {},
  };
}

export type PropsRun = {
  offsetMs: number;
  /** From sending the props job to its bitmap reaching the renderer's port. */
  propsMs: number;
  /** From sending the slide job to its bitmap reaching the renderer's port. */
  slideMs: number;
  /** The props bitmap reached the renderer before the slide's. */
  propsFirst: boolean;
  slide?: Extract<FromAsset, { t: 'done' }>;
  props?: Extract<FromAsset, { t: 'done' }>;
};

async function propsScenario(workerUrl: string, width: number, height: number, offsets: number[]) {
  await putOpfs('big-photo', await photo(6000, 4000));
  await putOpfs('side-photo', await photo(4000, 3000));
  const worker = new Worker(workerUrl);
  const errors: string[] = [];
  worker.onerror = (e) => errors.push(e.message);
  const render = new MessageChannel();
  const link = new MessageChannel();
  const arrivals = new Map<string, number>();
  render.port2.onmessage = (
    e: MessageEvent<{ key: string; bitmap: ImageBitmap; over?: ImageBitmap | null }>,
  ) => {
    arrivals.set(e.data.key, performance.now());
    e.data.bitmap.close();
    e.data.over?.close();
  };
  const replies: FromAsset[] = [];
  link.port2.onmessage = (e: MessageEvent<FromAsset>) => replies.push(e.data);
  worker.postMessage({ t: 'init', width, height, token: '', apiPrefix: '/api/v1' });
  worker.postMessage({ t: 'ports', render: render.port1, link: link.port1 }, [render.port1, link.port1]);
  const until = async (ok: () => boolean, ms = 20_000) => {
    const end = performance.now() + ms;
    while (!ok()) {
      if (performance.now() > end) throw new Error(`timed out; replies ${JSON.stringify(replies.slice(-3))}`);
      await sleep(2);
    }
  };
  // Warm the code paths (and the text engine) once, untimed.
  link.port2.postMessage({ t: 'job', job: propsJob('pr|warmup', '10:00'), role: 'live' });
  link.port2.postMessage({ t: 'job', job: heavySlide('sl|warmup'), role: 'armed' });
  await until(() => arrivals.has('sl|warmup') && arrivals.has('pr|warmup'));
  const runs: PropsRun[] = [];
  for (const [i, offset] of offsets.entries()) {
    // Nothing cached: the slide decodes and prepares both photos again.
    link.port2.postMessage({ t: 'prune', keep: [] });
    await sleep(50);
    const sk = `sl|heavy|${i}`;
    const pk = `pr|${i}`;
    const t0 = performance.now();
    link.port2.postMessage({ t: 'job', job: heavySlide(sk), role: 'armed' });
    await sleep(offset);
    const tp = performance.now();
    link.port2.postMessage({ t: 'job', job: propsJob(pk, `10:${String(i).padStart(2, '0')}`) });
    const done = (k: string) =>
      replies.find((r): r is Extract<FromAsset, { t: 'done' }> => r.t === 'done' && r.key === k);
    // The bitmaps reach the renderer's port, the results the link's: both, for both jobs.
    await until(() => arrivals.has(sk) && arrivals.has(pk) && !!done(sk) && !!done(pk));
    runs.push({
      offsetMs: offset,
      propsMs: arrivals.get(pk)! - tp,
      slideMs: arrivals.get(sk)! - t0,
      propsFirst: arrivals.get(pk)! < arrivals.get(sk)!,
      slide: done(sk),
      props: done(pk),
    });
  }
  worker.terminate();
  return { runs, errors, failures: replies.filter((r) => r.t === 'error') };
}

/** Weighted centroid of the pixels near `rgb` (a marker), in the target's pixels. */
function centroid(
  d: Uint8ClampedArray,
  w: number,
  rgb: [number, number, number],
): [number, number] | undefined {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const dist = Math.abs(d[i]! - rgb[0]) + Math.abs(d[i + 1]! - rgb[1]) + Math.abs(d[i + 2]! - rgb[2]);
    if (dist > 150) continue;
    const wgt = 1 - dist / 150;
    const p = i / 4;
    sx += (p % w) * wgt;
    sy += Math.floor(p / w) * wgt;
    n += wgt;
  }
  return n > 4 ? [sx / n, sy / n] : undefined;
}

function pixels(b: ImageBitmap): Uint8ClampedArray {
  const c = new OffscreenCanvas(b.width, b.height);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(b, 0, 0);
  return x.getImageData(0, 0, b.width, b.height).data;
}

export type GeometryCase = {
  name: string;
  scaled: boolean;
  cropped: boolean;
  meanDiff: number;
  psnr: number;
  /** Marker centroid distance between the two paths, px (max over the markers both show). */
  markerShift: number;
  markers: number;
};

async function geometryScenario() {
  const iw = 6000;
  const ih = 4000;
  const marks: [number, number][] = [
    [3000, 2000],
    [4700, 3100],
    [5200, 2600],
    [1500, 900],
  ];
  const blob = await photo(iw, ih, marks);
  const full = await createImageBitmap(blob);
  const targets: [string, PictureTarget][] = [
    ['cover 1080p', pictureTarget({ box: box(0, 0, 1920, 1080), fit: 'cover' }, 1)!],
    [
      'crop, stretched, sub-pixel box',
      pictureTarget(
        { box: box(100.3, 50.6, 480.2, 270.1), fit: 'stretch', crop: { l: 0.6, t: 0.5, r: 0.1, b: 0.1 } },
        1,
      )!,
    ],
    ['contain, sub-pixel box', pictureTarget({ box: box(300.7, 120.2, 800.4, 600.3), fit: 'contain' }, 1)!],
    ['cover overflowing', pictureTarget({ box: box(-400, -300, 1400, 900), fit: 'cover' }, 1)!],
  ];
  const colours: [number, number, number][] = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 0, 255],
  ];
  const cases: GeometryCase[] = [];
  for (const [name, t] of targets) {
    const d = createDecoder({
      read: async () => ({ blob, source: 'opfs' }),
      createImageBitmap: (...a: unknown[]) =>
        (createImageBitmap as (...b: unknown[]) => Promise<ImageBitmap>)(...a),
      ImageDecoder: (globalThis as { ImageDecoder?: ImageDecoderCtor }).ImageDecoder,
    });
    const want = preparePicture(full, t)!;
    const src = await d.decode('photo', { targets: [t] });
    const got = d.prepare(src, t)!;
    src.close();
    const a = pixels(want);
    const b = pixels(got);
    let sum = 0;
    let se = 0;
    let n = 0;
    for (let i = 0; i < a.length; i++) {
      if ((i & 3) === 3) continue;
      const e = Math.abs(a[i]! - b[i]!);
      sum += e;
      se += e * e;
      n++;
    }
    let shift = 0;
    let seen = 0;
    for (const c of colours) {
      const p = centroid(a, t.w, c);
      const q = centroid(b, t.w, c);
      if (!p || !q) continue;
      seen++;
      shift = Math.max(shift, Math.hypot(p[0] - q[0], p[1] - q[1]));
    }
    cases.push({
      name,
      scaled: d.stats.scaled > 0,
      cropped: d.stats.cropped > 0,
      meanDiff: sum / n,
      psnr: se ? 10 * Math.log10((255 * 255 * n) / se) : Number.POSITIVE_INFINITY,
      markerShift: shift,
      markers: seen,
    });
    want.close();
    got.close();
  }
  // Bands: a 4K cover target, a sub-pixel one, masked and mirrored ones and a turned masked one, in bands of
  // 2^19 pixels, against one pass.
  const bands: { name: string; differing: number; steps: number; levels: number }[] = [];
  for (const [name, t] of [
    ['4K cover', pictureTarget({ box: box(0, 0, 1920, 1080), fit: 'cover' }, 2)!],
    ['sub-pixel contain', pictureTarget({ box: box(300.7, 120.2, 800.4, 600.3), fit: 'contain' }, 2)!],
    [
      'ellipse mask, mirrored',
      pictureTarget(
        { box: box(200.5, 100, 1200, 900), fit: 'stretch', mask: { preset: 'ellipse' }, flipH: true },
        2,
      )!,
    ],
    [
      'star mask, mirrored, cropped',
      pictureTarget(
        {
          box: box(-150, 140.3, 1300, 800),
          fit: 'cover',
          crop: { l: 0.1, t: 0, r: 0.2, b: 0.1 },
          mask: { preset: 'star5' },
          flipV: true,
        },
        2,
      )!,
    ],
    [
      'turned star mask',
      pictureTarget(
        {
          box: { ...box(300, 200, 900, 700), rotation: 30 },
          fit: 'cover',
          mask: { preset: 'star5' },
          flipV: true,
        },
        2,
      )!,
    ],
  ] as const) {
    const one = pixels(preparePicture(full, t)!);
    const g = preparePictureSteps(full, t, undefined, 1 << 19);
    let steps = 1;
    let r = g.next();
    while (!r.done) {
      steps++;
      r = g.next();
    }
    const banded = pixels(r.value!);
    let differing = 0;
    let levels = 0;
    for (let i = 0; i < one.length; i += 4) {
      let d = Math.abs(one[i + 3]! - banded[i + 3]!);
      for (let c = 0; c < 3; c++)
        d = Math.max(
          d,
          Math.round(Math.abs(one[i + c]! * one[i + 3]! - banded[i + c]! * banded[i + 3]!) / 255),
        );
      if (one[i] !== banded[i] || one[i + 1] !== banded[i + 1] || one[i + 2] !== banded[i + 2] || d)
        differing++;
      levels = Math.max(levels, d);
    }
    bands.push({ name, differing, steps, levels });
  }
  full.close();
  return { cases, bands };
}

export type DecodeTiming = {
  source: string;
  output: string;
  path: 'whole' | 'crop-aware';
  /** Median over the repetitions: decode and prepare, and the longest task of the thread meanwhile. */
  ms: number;
  longestTaskMs: number;
  scaled: boolean;
};

/**
 * Decode and prepare a full-frame cover picture both ways (`bench/lanes.ts`): the whole file then
 * `preparePicture`, and the crop-aware decoder. The longest task is the longest gap of a 1 ms timer chain
 * running meanwhile on the same thread, which is what a props job would have waited behind.
 */
async function decodeScenario(reps: number): Promise<DecodeTiming[]> {
  const out: DecodeTiming[] = [];
  for (const [w, h] of [
    [3840, 2160],
    [6000, 4000],
  ] as const) {
    const blob = await photo(w, h);
    for (const scale of [1, 2]) {
      const t = pictureTarget({ box: box(0, 0, 1920, 1080), fit: 'cover' }, scale)!;
      const ms: Record<'whole' | 'crop-aware', number[]> = { whole: [], 'crop-aware': [] };
      const gaps: Record<'whole' | 'crop-aware', number[]> = { whole: [], 'crop-aware': [] };
      let scaled = false;
      // The two paths alternate, so a drift of the machine's load affects both alike.
      for (let r = 0; r < reps; r++)
        for (const path of r % 2 ? (['crop-aware', 'whole'] as const) : (['whole', 'crop-aware'] as const)) {
          await sleep(30);
          let last = performance.now();
          let longest = 0;
          let on = true;
          const tick = () => {
            if (!on) return;
            const now = performance.now();
            longest = Math.max(longest, now - last);
            last = now;
            setTimeout(tick, 1);
          };
          setTimeout(tick, 1);
          const t0 = performance.now();
          let bmp: ImageBitmap;
          if (path === 'whole') {
            const full = await createImageBitmap(blob);
            bmp = preparePicture(full, t)!;
            full.close();
          } else {
            const d = createDecoder({
              read: async () => ({ blob, source: 'opfs' }),
              createImageBitmap: (...a: unknown[]) =>
                (createImageBitmap as (...b: unknown[]) => Promise<ImageBitmap>)(...a),
              ImageDecoder: (globalThis as { ImageDecoder?: ImageDecoderCtor }).ImageDecoder,
            });
            const src = await d.decode('x', { targets: [t] });
            bmp = d.prepare(src, t)!;
            src.close();
            scaled = d.stats.scaled > 0;
          }
          ms[path].push(performance.now() - t0);
          await sleep(5);
          on = false;
          gaps[path].push(longest);
          bmp.close();
        }
      const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
      for (const path of ['whole', 'crop-aware'] as const)
        out.push({
          source: `${w}x${h}`,
          output: scale === 1 ? '1080p' : '4K',
          path,
          ms: med(ms[path]),
          longestTaskMs: med(gaps[path]),
          scaled: path === 'crop-aware' && scaled,
        });
    }
  }
  return out;
}

// ---- B1 pictures --------------------------------------------------------------

/** CRC-32 of PNG chunks. */
function crc32(b: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < b.length; i++) {
    c ^= b[i]!;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

/**
 * An opaque RGB PNG (colour type 2, which the picture path reads as opaque from its header) of `w` x `h` in four
 * quadrants: red top left, green top right, blue bottom left, yellow bottom right. Canvas encoders write RGBA, so it
 * is built here (zlib through CompressionStream).
 */
async function rgbPng(w: number, h: number): Promise<Blob> {
  const raw = new Uint8Array((w * 3 + 1) * h);
  const q = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 0],
  ];
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const c = q[(y < h / 2 ? 0 : 2) + (x < w / 2 ? 0 : 1)]!;
      raw.set(c, row + 1 + x * 3);
    }
  }
  const z = new Uint8Array(
    await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer(),
  );
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w);
  new DataView(ihdr.buffer).setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Blob([sig, chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))], {
    type: 'image/png',
  });
}

export type PictureRun = {
  window: [number, number];
  hash: string;
  report?: FromAsset;
  content?: { width: number; height: number; scale?: number; opaque?: boolean; what?: string };
  /** Pixels of the delivered bitmap drawn 1:1: [x, y, r, g, b]. */
  pixels: number[][];
};

/** One picture job on a fresh asset worker of window `w` x `h`: its report and the content its render port got. */
async function pictureRun(workerUrl: string, w: number, h: number, hash: string): Promise<PictureRun> {
  const worker = new Worker(workerUrl);
  const render = new MessageChannel();
  const link = new MessageChannel();
  const out: PictureRun = { window: [w, h], hash, pixels: [] };
  const got = new Promise<void>((resolve) => {
    render.port2.onmessage = (e: MessageEvent<Record<string, unknown> & { bitmap: ImageBitmap }>) => {
      const b = e.data.bitmap;
      out.content = {
        width: b.width,
        height: b.height,
        ...(e.data.scale !== undefined ? { scale: e.data.scale as number } : {}),
        ...(e.data.opaque !== undefined ? { opaque: e.data.opaque as boolean } : {}),
        what: e.data.what as string,
      };
      const c = new OffscreenCanvas(b.width, b.height);
      const x = c.getContext('2d')!;
      x.drawImage(b, 0, 0);
      const at = (px: number, py: number) => {
        const d = x.getImageData(px, py, 1, 1).data;
        out.pixels.push([px, py, d[0]!, d[1]!, d[2]!]);
      };
      const W = b.width;
      const H = b.height;
      // Each corner, each quadrant's centre, and just either side of the vertical split at mid-height of the top.
      for (const [px, py] of [
        [2, 2],
        [W - 3, 2],
        [2, H - 3],
        [W - 3, H - 3],
        [W / 4, H / 4],
        [(3 * W) / 4, H / 4],
        [W / 4, (3 * H) / 4],
        [(3 * W) / 4, (3 * H) / 4],
        [W / 2 - 6, H / 4],
        [W / 2 + 6, H / 4],
      ] as const)
        at(Math.round(px), Math.round(py));
      b.close();
      resolve();
    };
  });
  const reported = new Promise<void>((resolve) => {
    link.port2.onmessage = (e: MessageEvent<FromAsset>) => {
      if (e.data.t === 'picture') {
        out.report = e.data;
        resolve();
      }
    };
  });
  worker.postMessage({ t: 'init', width: w, height: h, token: '', apiPrefix: '/api/v1' });
  worker.postMessage({ t: 'ports', render: render.port1, link: link.port1 }, [render.port1, link.port1]);
  link.port2.postMessage({ t: 'watch', gen: 1, beatMs: 1000, sliceMs: 50 });
  link.port2.postMessage({
    t: 'picture',
    job: {
      kind: 'picture',
      layer: 1,
      key: `pic|${hash}`,
      hash,
      w: 1920,
      h: 1080,
      cue: 1,
      role: 'live',
      rank: 1,
      gen: 1,
      job: 1,
      go: 1,
    },
  });
  const timeout = sleep(20_000).then(() => {
    throw new Error(`picture ${hash} at ${w}x${h}: no report`);
  });
  await Promise.race([reported, timeout]);
  if ((out.report as { outcome?: string }).outcome === 'delivered') await Promise.race([got, timeout]);
  worker.terminate();
  return out;
}

/** B1 pictures: a 1920 opaque PNG at 3840 and at 1280, and a 4000x3000 PNG refused undecoded. */
async function pictureScenario(workerUrl: string): Promise<PictureRun[]> {
  await putOpfs('b1-quad-1920', await rgbPng(1920, 1080));
  await putOpfs('b1-big-4000', await rgbPng(4000, 3000));
  return [
    await pictureRun(workerUrl, 3840, 2160, 'b1-quad-1920'),
    await pictureRun(workerUrl, 1280, 720, 'b1-quad-1920'),
    await pictureRun(workerUrl, 1920, 1080, 'b1-big-4000'),
  ];
}

/**
 * B1 stand-in: a stand-in waits for the fonts sent before it, not for ones sent after. One worker kept between
 * the steps; the test's route holds each font file's hub read until it releases it.
 */
let fontGate: { link: MessagePort; reports: string[] } | null = null;

function standInMsg(key: string, cue: number, words: string): unknown {
  const slide: Slide = {
    id: key,
    objects: [{ id: 't', type: 'text', box: box(100, 100, 1200, 200), text: words, style, opacity: 1 }],
  };
  return {
    t: 'standIn',
    job: { kind: 'slide', layer: 1, key, cueIndex: cue, slide, isSong: false, look: LOOK_MAIN, images: {} },
    meta: { layer: 1, key, cue, role: 'live', gen: 1, job: cue, go: cue },
  };
}

const fontsMsg = (hash: string) => ({
  t: 'fonts',
  fonts: [{ family: `Gate ${hash}`, weight: 400, style: 'normal', hash }],
});

/** Start the worker (1920x1080, watched). */
async function fontGateStart(workerUrl: string): Promise<void> {
  const worker = new Worker(workerUrl);
  const render = new MessageChannel();
  const link = new MessageChannel();
  render.port2.onmessage = (e: MessageEvent<{ bitmap?: ImageBitmap }>) => e.data.bitmap?.close();
  const reports: string[] = [];
  link.port2.onmessage = (e: MessageEvent<FromAsset>) => {
    if (e.data.t === 'standIn') reports.push(`${e.data.key}:${e.data.outcome}`);
  };
  worker.postMessage({ t: 'init', width: 1920, height: 1080, token: '', apiPrefix: '/api/v1' });
  worker.postMessage({ t: 'ports', render: render.port1, link: link.port1 }, [render.port1, link.port1]);
  link.port2.postMessage({ t: 'watch', gen: 1, beatMs: 1000, sliceMs: 50 });
  fontGate = { link: link.port2, reports };
}

/** Send `fonts` (a held file) and a stand-in in the order given; the reports after `ms`. */
async function fontGateStep(order: ('fonts' | 'standIn')[], hash: string, key: string, ms: number) {
  const g = fontGate!;
  for (const o of order)
    g.link.postMessage(o === 'fonts' ? fontsMsg(hash) : standInMsg(key, 7, 'Gated words'));
  await sleep(ms);
  return [...g.reports];
}

/** The reports once `key` reported (or after 10 s). */
async function fontGateWait(key: string): Promise<string[]> {
  const g = fontGate!;
  const end = performance.now() + 10_000;
  while (!g.reports.some((r) => r.startsWith(`${key}:`)) && performance.now() < end) await sleep(5);
  return [...g.reports];
}

/**
 * d/svc deepen1 (`JUMP_STANDIN_ON`): a jump to a cold slide, as the asset worker gets it (the live job of a slide
 * whose underlay frame is not made: 240 squares and a text box). What its render port gets for that key, in order:
 * whether each copy is a refresh, its fade, its role and when it arrived (ms after the job was sent). `jump` is the
 * window's `?jump=` (undefined: the switch's default, off in 0.16.0; 'standin': the test-mode on path).
 */
export type JumpArrival = { refresh: boolean; fadeMs: number; role: string; atMs: number };

function coldSlide(key: string): AssetJob {
  // 240 squares (past the 200 a slide draws directly, so the rest is the underlay frame, not made yet: the slide is
  // cold) and a text box (what the stand-in shows). `full` is the slide before the live clamp's cut, as the link sends
  // it for a slide past a count (renderer plan.ts `SlideDesc.full`).
  const objects = [
    ...Array.from({ length: 240 }, (_, i) => ({
      id: `s${i}`,
      type: 'shape',
      shape: 'rect',
      box: box(20 + (i % 20) * 90, 20 + Math.floor(i / 20) * 60, 80, 50),
      fill: { r: 40 + ((i * 7) % 150), g: 60, b: 90, a: 1 },
      opacity: 1,
      radius: 0,
    })),
    { id: 't', type: 'text', box: box(100, 800, 1720, 200), text: 'Jump here', style, opacity: 1 },
  ] as Slide['objects'];
  const slide: Slide = { id: key, objects };
  return {
    kind: 'slide',
    layer: 1,
    key,
    cueIndex: 3,
    slide,
    full: slide,
    isSong: false,
    look: LOOK_MAIN,
    images: {},
  } as AssetJob;
}

async function jumpScenario(
  workerUrl: string,
  jump?: 'whole' | 'standin',
): Promise<{ arrivals: JumpArrival[]; errors: string[] }> {
  const worker = new Worker(workerUrl);
  const errors: string[] = [];
  worker.onerror = (e) => errors.push(e.message);
  const render = new MessageChannel();
  const link = new MessageChannel();
  const key = 'sl|jump';
  const arrivals: JumpArrival[] = [];
  let t0 = 0;
  render.port2.onmessage = (
    e: MessageEvent<{
      key: string;
      bitmap: ImageBitmap;
      over?: ImageBitmap | null;
      refresh?: boolean;
      refreshFadeMs?: number;
      role?: string;
    }>,
  ) => {
    if (e.data.key === key)
      arrivals.push({
        refresh: !!e.data.refresh,
        fadeMs: e.data.refreshFadeMs ?? 0,
        role: String(e.data.role ?? ''),
        atMs: performance.now() - t0,
      });
    e.data.bitmap.close();
    e.data.over?.close();
  };
  const replies: FromAsset[] = [];
  link.port2.onmessage = (e: MessageEvent<FromAsset>) => replies.push(e.data);
  worker.postMessage({
    t: 'init',
    width: 1920,
    height: 1080,
    token: '',
    apiPrefix: '/api/v1',
    ...(jump ? { drawing: { jump } } : {}),
  });
  worker.postMessage({ t: 'ports', render: render.port1, link: link.port1 }, [render.port1, link.port1]);
  link.port2.postMessage({ t: 'watch', gen: 1, beatMs: 1000, sliceMs: 50 });
  await sleep(100);
  t0 = performance.now();
  link.port2.postMessage({ t: 'job', job: coldSlide(key), role: 'live' });
  const end = performance.now() + 30_000;
  const done = () => replies.some((r) => r.t === 'done' && (r as { key?: string }).key === key);
  while (!done() && performance.now() < end) await sleep(5);
  await sleep(300);
  worker.terminate();
  if (!done()) errors.push(`no done for ${key}; replies ${JSON.stringify(replies.slice(-3))}`);
  for (const r of replies) if (r.t === 'error') errors.push(JSON.stringify(r));
  return { arrivals, errors };
}

(window as unknown as { __lanes: unknown }).__lanes = {
  props: propsScenario,
  pictures: pictureScenario,
  fontGateStart,
  fontGateStep,
  fontGateWait,
  geometry: geometryScenario,
  decodes: decodeScenario,
  jump: jumpScenario,
};
