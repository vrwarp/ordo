import { LOOK_MAIN, type Slide } from '@ordo/domain';
import { type BuildPart, drawParts, planBuild, PS_SIZE, rasterSlide } from '@ordo/renderer';
import { BitmapCache } from '@ordo/renderer/bitmap-cache.ts';
import { clearSpriteCache, spriteCache } from '@ordo/renderer/spritecache.ts';
import { unitCache } from '@ordo/renderer/units.ts';
import { closable } from '../../src/photo.ts';
import { BUILD, SLIDES } from './draw.ts';

/**
 * How much a TV can hold, and whether a long deck leaves anything behind. A page cannot ask how much memory it
 * uses (`performance.memory` counts scripts, not pictures), so what is left is measured by filling it: the laptop
 * has the last figure when the TV gives up. Filled fresh and again after a long deck, the two say what the deck kept.
 */

const W = 1920;
const H = 1080;
const PICTURE_MB = (W * H * 4) / 1e6;
const MB = 1024 * 1024;

/** The limits meant for a Chromecast; ordo's own are 256, 192 and 64 to 128 MB. */
const LIMITS = { photos: 32 * MB, units: 16 * MB, sprites: 16 * MB };
/** A computer never gives up: enough is enough. */
const FILL_TO_MB = 1000;
/**
 * A Chromecast Ultra froze past 16 pictures (133 MB) and had to be unplugged. The tests that only ask whether there is
 * room enough stop at 12, just past the 96 MB aimed at.
 */
export const ENOUGH_MB = 100;
const SLIDE_COUNT = 160;

export type Tools = {
  add(s: string): void;
  /** A replaced last line: what goes on, kept by the laptop. */
  mark(s: string): void;
  wait(ms: number): Promise<unknown>;
  size(w: number): CanvasRenderingContext2D;
  play(): Promise<void>;
  stopVideo(): void;
  heap(): string;
  /** How long a minute is: shorter where the run itself is tried out. */
  minute: number;
};

const paper = (w = W, h = H) => {
  const c = new OffscreenCanvas(w, h);
  // As the output app's asset worker draws: in plain memory.
  return { c, g: c.getContext('2d', { willReadFrequently: true })! };
};

/** Noise, which no memory compression makes smaller. */
function noise(w: number, h: number): OffscreenCanvas {
  const { c, g } = paper(w, h);
  const d = g.createImageData(w, h);
  const px = new Uint32Array(d.data.buffer);
  let s = 0x2545f491;
  for (let i = 0; i < px.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    px[i] = s | 0xff000000;
  }
  g.putImageData(d, 0, 0);
  return c;
}

/** Holds one more full-screen picture at a time until the TV gives up. */
export async function fill(t: Tools, title: string, toMB = FILL_TO_MB): Promise<number> {
  t.add(`${title}: full-screen pictures held, ${PICTURE_MB.toFixed(1)} MB each`);
  t.add('');
  const held: ImageBitmap[] = [];
  const grain = noise(W, H);
  const eye = paper(1, 1).g;
  const screen = t.size(W);
  const green = (b: ImageBitmap) => {
    eye.clearRect(0, 0, 1, 1);
    eye.drawImage(b, 10, 10, 1, 1, 0, 0, 1, 1);
    const [r, g] = eye.getImageData(0, 0, 1, 1).data;
    return r! < 60 && g! > 200;
  };
  let slowest = 0;
  try {
    while ((held.length + 1) * PICTURE_MB <= toMB) {
      const n = held.length + 1;
      const t0 = performance.now();
      const { c, g } = paper();
      const by = (n * 97) % W;
      g.drawImage(grain, by, 0);
      g.drawImage(grain, by - W, 0);
      g.fillStyle = '#00ff00';
      g.fillRect(0, 0, 40, 40);
      const b = c.transferToImageBitmap();
      held.push(b);
      screen.drawImage(b, 0, 0);
      if (!green(b) || !green(held[0]!)) {
        t.mark(`  ${n} held, ${Math.round(n * PICTURE_MB)} MB: A PICTURE CAME BACK EMPTY`);
        return held.length - 1;
      }
      const took = performance.now() - t0;
      slowest = Math.max(slowest, took);
      t.mark(
        `  ${n} held, ${Math.round(n * PICTURE_MB)} MB (this one ${Math.round(took)} ms, slowest ${Math.round(slowest)} ms)`,
      );
      // The laptop must have the figure before the next one is tried.
      await t.wait(160);
    }
    t.add(`  the TV held them all; stopped at ${toMB} MB`);
    return held.length;
  } finally {
    for (const b of held) b.close();
    t.size(1);
  }
}

/** A budget the caches do not offer to set yet. */
function limit(cache: object, bytes: number): void {
  Object.assign(cache, { budget: bytes, maxBudget: bytes });
}

const middle = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;

/** Hours and minutes. */
const clock = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`;

/**
 * A long service: photos, songs, tables, builds and now and then a video, holding this slide and the next. `endless`:
 * until it is stopped, with a line every ten minutes. `slides`: without the videos; `videos`: nothing else, to tell which
 * of them a TV dies of. A Chromecast Ultra ended twice within the five slides that have a photo of twelve megapixels:
 * `small` has none of those, as in ordo itself, and `large` has one every four slides.
 * `freed` is `small` with photos that the browser keeps no copy of, as ordo itself has them; `words` has no photos.
 */
export type Endless = 'all' | 'slides' | 'videos' | 'small' | 'large' | 'freed' | 'words';
export async function longDeck(t: Tools, endless?: Endless): Promise<void> {
  limit(unitCache, LIMITS.units);
  limit(spriteCache, LIMITS.sprites);
  const photos = new BitmapCache<ImageBitmap>(LIMITS.photos, 64);
  t.add(
    endless
      ? `AN ENDLESS DECK at ${W} (${endless}), until it is stopped`
      : `A LONG DECK of ${SLIDE_COUNT} slides at ${W}`,
  );
  t.add('  getting ready');

  // Eight files stand for forty photos: each comes from its file again once it is forgotten.
  const files: Blob[] = [];
  const grain = noise(480, 320);
  for (let i = 0; i < 8; i++) {
    const { c, g } = paper(W, 1280);
    g.fillStyle = `hsl(${i * 45}, 45%, 40%)`;
    g.fillRect(0, 0, W, 1280);
    g.globalAlpha = 0.25;
    g.drawImage(grain, 0, 0, W, 1280);
    files.push(await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
    c.width = 0;
  }
  const big = await (await fetch('../big.jpg')).blob();
  const photo = async (n: number, i: number): Promise<ImageBitmap> => {
    // The large one is decoded each time.
    const key = n < 0 ? `big${i}` : `p${n}`;
    return (
      photos.get(key) ??
      photos.set(
        key,
        await (n < 0
          ? createImageBitmap(big, { resizeWidth: W, resizeHeight: 1440 })
          : createImageBitmap(files[n % files.length]!).then((b) => (endless === 'freed' ? closable(b) : b))),
      )
    );
  };
  const draw = (slide: Slide, w: number, p?: ImageBitmap): ImageBitmap => {
    const { c, g } = paper(w, Math.round((w * 9) / 16));
    rasterSlide(g, slide, LOOK_MAIN, w / 1920, (id) => (id === 'photo' ? p : undefined), {
      isSong: !!slide.lyricObjectId,
    });
    const b = c.transferToImageBitmap();
    // Let go at once, not when the browser gets to it.
    c.width = 0;
    return b;
  };
  let worst = { ms: 0, of: '' };
  let so = '';
  /** What an endless run is at, if that is the last thing heard; the pause lets the word leave the TV. */
  const at = async (i: number, what: string) => {
    if (!endless || !i) return;
    t.mark(`  ${clock(minutes())} slide ${i}, at: ${what}${so && `; so far ${so}`}`);
    await t.wait(20);
  };
  const started = performance.now();
  const minutes = () => (performance.now() - started) / t.minute;
  const make = async (i: number): Promise<ImageBitmap> => {
    // Of twelve: six photos, three songs, two tables, a heavy one. Words differ from slide to slide.
    const kind = (endless === 'words' ? [0, 2, 0, 3] : [1, 0, 1, 2, 1, 0, 1, 3, 1, 0, 1, 2])[
      i % (endless === 'words' ? 4 : 12)
    ]!;
    const s = JSON.parse(JSON.stringify(SLIDES[kind]!.slide)) as Slide;
    for (const o of s.objects) if (o.type === 'text' && !o.runs) o.text = `${i + 1}. ${o.text}`;
    // The camera's own twelve megapixels, now and then.
    const large =
      endless === 'large' ? i % 4 === 2 : endless !== 'small' && endless !== 'freed' && i % 40 === 20;
    const n = large ? -1 : (i * 7) % 40;
    await at(i, `${large && kind === 1 ? 'photo of 12 megapixels' : SLIDES[kind]!.name}`);
    const t0 = performance.now();
    const p = kind === 1 ? await photo(n, i) : undefined;
    const t1 = performance.now();
    const b = draw(s, W, p);
    const t2 = performance.now();
    if (t2 - t0 > worst.ms)
      worst = {
        ms: t2 - t0,
        of: `slide ${i}, ${SLIDES[kind]!.name}: photo${n < 0 ? ' of 12 megapixels' : ''} ${Math.round(t1 - t0)}, drawing ${Math.round(t2 - t1)}`,
      };
    return b;
  };

  const screen = t.size(W);
  const show = (forMs: number, paint: (at: number) => void) =>
    new Promise<void>((done, fail) => {
      let first = 0;
      const tick = (now: number) => {
        first ||= now;
        try {
          paint(now - first);
        } catch (e) {
          fail(e as Error);
          return;
        }
        if (now - first < forMs) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
  const state = new Float64Array(PS_SIZE);
  let times: number[] = [];
  let shown = await make(0);
  let from = 1;
  let lineAt = 10;
  let failed = 0;
  let videos = 0;
  let inARow = 0;
  let why = '';
  const letGo = () => {
    shown.close();
    photos.budgetBytes = 0;
    photos.prune(new Set());
    photos.budgetBytes = LIMITS.photos;
    clearSpriteCache();
    unitCache.clear();
  };
  const slide = async (i: number) => {
    const t0 = performance.now();
    const next = await make(i);
    times.push(performance.now() - t0);
    const last = shown;
    await at(i, 'fading in');
    await show(250, (at) => {
      screen.globalAlpha = 1;
      screen.drawImage(last, 0, 0);
      screen.globalAlpha = Math.min(1, at / 250);
      screen.drawImage(next, 0, 0);
      screen.globalAlpha = 1;
    });
    last.close();
    shown = next;

    if (i % 20 === 5) {
      await at(i, 'a build');
      const w = 1280;
      const parts: BuildPart<ImageBitmap>[] = (planBuild(BUILD)?.parts ?? []).map((p) => ({
        bitmap: draw(p.slide, w),
        x: 0,
        y: 0,
        w,
        h: 720,
        box: (p.box ?? [0, 0, 1920, 1080]).map((v) => (v * w) / 1920),
        fx: p.fx,
      }));
      const c = t.size(w);
      await show(800, (at) => {
        c.drawImage(shown, 0, 0, w, 720);
        drawParts(c, parts, { n: 0, at: 0 }, at, w, 720, state);
      });
      for (const p of parts) p.bitmap.close();
      t.size(W);
    }
  };
  const one = async (i: number) => {
    if (endless !== 'videos') await slide(i);
    if (endless === 'videos' || (i % 40 === 15 && endless !== 'slides' && endless !== 'large')) {
      t.size(1);
      try {
        await at(i, 'a video');
        await t.play();
        videos++;
      } finally {
        t.stopVideo();
        t.size(W);
      }
    }
  };
  try {
    for (let i = 1; endless || i <= SLIDE_COUNT; i++) {
      try {
        await one(i);
        inARow = 0;
      } catch (e) {
        // One slide or video that fails is counted; a TV that can do no more ends it.
        if (!endless || ++inARow >= 10) throw e;
        failed++;
        why = String((e as Error)?.message ?? e).slice(0, 80);
        t.size(W);
      }
      if (endless) {
        const m = minutes();
        so = `made in ${Math.round(middle(times))} ms, slowest ${Math.round(worst.ms)} ms (${worst.of}); ${videos} videos; ${t.heap()}; failed ${failed}${why && ` (${why})`}`;
        if (m >= lineAt) {
          t.mark(`  ${clock(m)} slides ${from}-${i}: ${so}`);
          t.add('');
          times = [];
          worst = { ms: 0, of: '' };
          from = i + 1;
          lineAt += 10;
        }
        continue;
      }
      t.mark(`  slide ${i}`);
      if (i % 40 === 0) {
        t.mark(
          `  slides ${from}-${i}: made in ${Math.round(middle(times))} ms, slowest ${Math.round(Math.max(...times))} ms; ` +
            `held ${Math.round((photos.bytes + spriteCache.bytes() + unitCache.bytes()) / 1e6)} MB of photos and pieces; ${t.heap()}`,
        );
        if (i < SLIDE_COUNT) t.add('');
        times = [];
        from = i + 1;
      }
    }
  } finally {
    letGo();
    t.size(1);
  }
}
