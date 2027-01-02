import { fileUrl, filesBase, isControl, type Supervisor } from '@ordo/client';
import {
  type Font,
  type Look,
  type Media,
  type Slide,
  type TextObject,
  drawnMediaIds,
  isSvgMime,
  SVG_SCREEN_MAX_BYTES,
  stillFile,
  visibleFonts,
} from '@ordo/domain';
// The light module, not the @ordo/renderer barrel (services/fonts.ts).
import { standInFields } from '@ordo/renderer/text/metricFamilies.ts';
import { THUMB_SIZE } from '@ordo/domain/thumbSize.ts';
import { useEffect, useState } from 'react';
import { capabilities } from '../lib/capabilities.ts';
import { thisIsPhone } from '../lib/layout.ts';
import type { SlideParts, ThumbIn, ThumbJob, ThumbOut } from '../workers/thumb.worker.ts';

const MAX_ENTRIES = 800;

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const slideHashes = new WeakMap<Slide, string>();
function slideHash(s: Slide): string {
  let h = slideHashes.get(s);
  if (!h) {
    h = fnv(JSON.stringify(s));
    slideHashes.set(s, h);
  }
  return h;
}

/**
 * The file hash a media item shows as a still: the image itself, or a video's poster. The same file an
 * output draws for it (`stillFile`, design/27 §8), so thumbnails match the outputs.
 */
export function stillHash(m: Media | undefined): string | undefined {
  return m ? stillFile(m)?.hash : undefined;
}

/**
 * The file a media tile shows in the library, a picker or a background swatch: an SVG itself, where an
 * animated one moves (its still is what the screens draw, design/14 "Pictures"), else `stillHash`.
 */
export function tileHash(m: Media | undefined): string | undefined {
  return m && isSvgMime(m.original.mime) ? m.original.hash : stillHash(m);
}

/**
 * What a volunteer is told where an SVG is picked (design/15 "Media library"): the screens show it as a still,
 * an animated one at its first frame. One without its still (`delivery`: one this browser could not draw or
 * whose still the hub refused, or from before) is drawn by each Audience screen itself, during the service,
 * and not at all past `SVG_SCREEN_MAX_BYTES`.
 */
export function svgNote(m: Pick<Media, 'original' | 'delivery'> | undefined): string | undefined {
  if (!m || !isSvgMime(m.original.mime)) return undefined;
  if (!m.delivery)
    return m.original.bytes > SVG_SCREEN_MAX_BYTES
      ? `SVG without a still image (over ${SVG_SCREEN_MAX_BYTES / 1024 ** 2} MB): Audience screens won’t show it. Upload it again from this browser, or upload a PNG instead.`
      : 'SVG without a still image: each Audience screen draws it live when shown. Upload it again from this browser to create a still image.';
  return 'SVG: Audience screens show it as a still image (animated SVGs show their first frame); animation plays in previews only.';
}

type Pending = { resolve: (blob: Blob | undefined, keep: boolean, whole: boolean) => void };

/** Where thumbnails are kept beyond this page (services/thumbStore.ts). Neither of its two ever fails or rejects. */
export type ThumbKeeper = {
  read(job: ThumbJob): Promise<Blob | undefined>;
  /** One was drawn, with every file it needs. */
  drew(job: ThumbJob, blob: Blob): void;
};

/** Whether a slide's thumbnail is the same for everyone: a deck's slide as it is, in no look and of no larger size. */
export const keepable = (job: ThumbJob): boolean =>
  !!job.of &&
  !job.look &&
  !job.clear &&
  !job.nextSlide &&
  !job.props &&
  !job.propsNow &&
  !job.urls &&
  !job.guest &&
  !job.cacheName &&
  job.width === THUMB_SIZE.width &&
  job.height === THUMB_SIZE.height;

/**
 * Which thumbnail worker this page runs (B3 WordArt; owner, 2026-12-15: "bent on desktop now"): 'bent' on a computer
 * or a tablet (`workers/thumbBent.worker.ts`, a warped text drawn bent), 'flat' on a phone (`workers/thumb.worker.ts`,
 * the worker its compact precache holds, which never loads the 40-preset table). `thisIsPhone` is decided once for
 * the page, as the service worker's precache set is.
 */
export function thumbWorkerKind(phone: boolean = thisIsPhone()): 'bent' | 'flat' {
  return phone ? 'flat' : 'bent';
}

/**
 * Client for the thumbnail worker. Results are JPEG object URLs cached by (slide content, background,
 * look, size), LRU-evicted. Newest requests render first so the visible grid fills quickly.
 */
class Thumbs {
  private worker?: Worker;
  private cache = new Map<string, string>();
  private inflight = new Map<string, Promise<string | undefined>>();
  private waiting = new Map<number, Pending>();
  private queue: { id: number; job: ThumbJob; key: string }[] = [];
  /** Drawn when nothing else is to be: thumbnails nobody is waiting for. */
  private later: { id: number; job: ThumbJob; key: string }[] = [];
  private keeper: (() => Promise<ThumbKeeper>) | undefined;
  private busy = 0;
  private nextId = 1;
  private fontKey = '';

  private sup?: Supervisor;
  private fontMsg?: ThumbIn;
  private inWorker = new Map<number, { job: ThumbJob; key: string }>();

  /** Run the thumbnail worker under the operator's supervisor (restart on crash or missed heartbeats). */
  supervise(sup: Supervisor): void {
    if (this.sup === sup) return;
    this.sup = sup;
    if (this.worker) {
      this.worker.terminate();
      this.worker = undefined;
      this.requeueInFlight();
    }
  }

  private create(): Worker {
    // Two literal URLs: the bundler builds each worker from its own `new Worker(new URL(...))`.
    return this.kind() === 'bent'
      ? new Worker(new URL('../workers/thumbBent.worker.ts', import.meta.url), {
          type: 'module',
          name: 'ordo-thumbs',
        })
      : new Worker(new URL('../workers/thumb.worker.ts', import.meta.url), {
          type: 'module',
          name: 'ordo-thumbs',
        });
  }

  private workerKind?: 'bent' | 'flat';
  /** This page's worker kind (`thumbWorkerKind`), read once. */
  private kind(): 'bent' | 'flat' {
    this.workerKind ??= thumbWorkerKind();
    return this.workerKind;
  }

  private wire(w: Worker): void {
    this.worker = w;
    w.onmessage = (ev: MessageEvent<ThumbOut>) => {
      if (isControl(ev.data) || this.worker !== w) return;
      // A font that failed at first has loaded: thumbnails drawn before used a fallback for it.
      if (ev.data.t === 'fonts') {
        this.invalidate();
        return;
      }
      if (ev.data.t === 'decode') {
        const { id, hash } = ev.data;
        const img = new Image();
        img.src = fileUrl(hash);
        img.onload = async () => {
          try {
            const bmp = await createImageBitmap(img, { resizeWidth: 640, resizeQuality: 'medium' });
            w.postMessage({ t: 'decoded', id, hash, bmp } satisfies ThumbIn, [bmp]);
          } catch {
            w.postMessage({ t: 'decoded', id, hash } satisfies ThumbIn);
          }
        };
        img.onerror = () => {
          w.postMessage({ t: 'decoded', id, hash } satisfies ThumbIn);
        };
        return;
      }
      if (ev.data.t === 'motion') {
        const { t: _t, id, ...parts } = ev.data;
        this.motions.get(id)?.(parts);
        this.motions.delete(id);
        return;
      }
      if (this.motions.has(ev.data.id)) {
        this.motions.get(ev.data.id)?.(undefined);
        this.motions.delete(ev.data.id);
        return;
      }
      if (ev.data.t === 'fit') {
        this.fits.get(ev.data.id)?.(ev.data.fits);
        this.fits.delete(ev.data.id);
        return;
      }
      const p = this.waiting.get(ev.data.id);
      if (!p) return;
      this.waiting.delete(ev.data.id);
      this.inWorker.delete(ev.data.id);
      this.busy = Math.max(0, this.busy - 1);
      // A warped text drawn flat for want of its painter (`flat`): shown, not kept, so the next request loads it again.
      p.resolve(ev.data.blob, ev.data.flat !== true, ev.data.whole === true);
      this.pump();
    };
    // Geometry units only with a fine pointer: phones and tablets keep the legacy copies (design/27 §13).
    w.postMessage({
      t: 'init',
      finePointer: !capabilities().coarsePointer,
      files: filesBase(),
      cacheName: this.cacheName,
      guest: this.guest,
    } satisfies ThumbIn);
    if (this.fontMsg) w.postMessage(this.fontMsg);
  }

  private cacheName = 'ordo-files';
  private guest = false;

  /** Switch Cache API store and network-fallback policy on Guest <-> Trusted transitions. */
  configure(opts: { cacheName: string; guest: boolean }): void {
    const changed = this.cacheName !== opts.cacheName || this.guest !== opts.guest;
    this.cacheName = opts.cacheName;
    this.guest = opts.guest;
    if (!changed) return;
    this.fontKey = '';
    this.fontMsg = undefined;
    this.invalidate();
    this.worker?.postMessage({
      t: 'init',
      finePointer: !capabilities().coarsePointer,
      files: filesBase(),
      cacheName: this.cacheName,
      guest: this.guest,
    } satisfies ThumbIn);
  }

  /** A restarted worker lost its jobs: render them again (newest first, like any other request). */
  private requeueInFlight(): void {
    for (const [id, j] of this.inWorker) this.queue.push({ id, job: j.job, key: j.key });
    this.inWorker.clear();
    for (const end of this.motions.values()) end(undefined);
    this.motions.clear();
    for (const done of this.fits.values()) done(true);
    this.fits.clear();
    this.busy = 0;
  }

  private ensure(): Worker | undefined {
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return undefined;
    try {
      if (this.sup) {
        if (!this.sup.worker('thumbs'))
          this.sup.add<Worker>({
            name: 'thumbs',
            create: () => this.create(),
            start: (w, gen) => {
              if (gen > 0) this.requeueInFlight();
              this.wire(w);
              this.pump();
            },
            stop: () => {
              this.worker = undefined;
            },
            // A large image decode can hold the worker for a while; it is not on the live path.
            deadAfterMs: 5000,
          });
      } else this.wire(this.create());
    } catch {
      this.worker = undefined;
    }
    return this.worker;
  }

  setFonts(all: Font[]): void {
    const fonts = visibleFonts(all);
    const list = fonts.map((f) => ({
      family: f.family,
      weight: f.weight,
      style: f.style,
      hash: f.file.hash,
      url: fileUrl(f.file.hash),
      ...(f.scope ? { scope: f.scope } : {}),
      ...(f.standIn && f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
      ...(f.unicodeRange ? { covers: f.unicodeRange } : {}),
      ...standInFields(f),
    }));
    this.scoped = new Set(fonts.flatMap((f) => (f.scope ? [f.scope] : [])));
    const key = JSON.stringify(list);
    if (key === this.fontKey) return;
    this.fontKey = key;
    const msg: ThumbIn = {
      t: 'fonts',
      fonts: list.map((f) => ({ ...f, url: new URL(f.url, location.href).href })),
    };
    this.fontMsg = msg;
    // Only to a running worker: a worker started later gets the list first thing (wire). A phone starts it
    // with its first thumbnail (design/28 §7: the thumbnail worker is not part of a phone's first load).
    this.worker?.postMessage(msg);
    // Fonts changed: drop cached thumbnails so text re-renders with the right faces.
    this.invalidate();
  }

  /** Start the worker now (the regular layout, at Shell mount, as the venue PC and the iPad always did). */
  warm(): void {
    this.ensure();
  }

  /** Drop every cached thumbnail: the next request of each draws it again. */
  private invalidate(): void {
    for (const url of this.cache.values()) URL.revokeObjectURL(url);
    this.cache.clear();
    this.version++;
  }

  version = 0;

  /** Presentations with a deck-embedded face listed (B3): their thumbnails are drawn in their scope. */
  private scoped = new Set<string>();
  /** The font scope a thumbnail of presentation `id` is drawn in: its id when it has a listed embedded face. */
  scopeOf(id: string | undefined): string | undefined {
    return id && this.scoped.has(id) ? id : undefined;
  }

  keyOf(job: ThumbJob): string {
    const extra =
      job.clear || job.nextSlide || job.presentationKind
        ? // Look previews: the look's content too (an edited look re-renders under the same id).
          `:${job.look ? fnv(JSON.stringify(job.look)) : ''}:${job.clear ? Object.values(job.clear).join(',') : ''}:${job.nextSlide ? slideHash(job.nextSlide) : ''}:${job.presentationKind ?? ''}`
        : '';
    // The worker kind (B3 WordArt): a thumbnail drawn bent and one drawn flat never share a key.
    // A thumbnail drawn with a deck's embedded faces is another picture than the library's (B3).
    const scoped = job.fontScope ? `:scope=${job.fontScope}` : '';
    // 0.16.0 SO-5: a look preview with props (LOOK_PROPS_ON only) is another picture when its logo's picture changes.
    const logo = job.propsNow ? job.propsNow.logo?.mediaId : job.props?.logoMediaId;
    const propsKey =
      job.props || job.propsNow
        ? `:props=${logo ? `${logo}=${job.images[logo] ?? ''}` : ''}${job.propsNow ? `:now=${job.propsNow.key}` : ''}`
        : '';
    return `${slideHash(job.slide)}:${job.bg ?? ''}:${job.look?.id ?? 'authored'}:${job.width}:${this.version}:${this.kind()}${extra}${scoped}${propsKey}`;
  }

  peek(key: string): string | undefined {
    return this.cache.get(key);
  }

  get(job: ThumbJob): Promise<string | undefined> {
    const key = this.keyOf(job);
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return Promise.resolve(hit);
    }
    const inflight = this.inflight.get(key);
    if (inflight) return inflight;
    const keeper = !this.guest && keepable(job) ? this.keeper : undefined;
    if (!keeper && !this.ensure()) return Promise.resolve(undefined);
    const p = keeper ? this.kept(job, key, keeper) : this.drawn(job, key);
    this.inflight.set(key, p);
    return p;
  }

  /** Thumbnails of decks are looked for with `load`'s before they are drawn, and given to it when they were. */
  keepWith(load: () => Promise<ThumbKeeper>): void {
    let got: Promise<ThumbKeeper> | undefined;
    this.keeper = () => {
      got ??= load().catch((e) => {
        got = undefined;
        throw e;
      });
      return got;
    };
  }

  private async kept(
    job: ThumbJob,
    key: string,
    load: () => Promise<ThumbKeeper>,
  ): Promise<string | undefined> {
    const keeper = await load().catch(() => undefined);
    const blob = await keeper?.read(job);
    if (blob) return this.hold(key, blob, true);
    if (!this.ensure()) {
      this.inflight.delete(key);
      return undefined;
    }
    return this.drawn(job, key, keeper);
  }

  private drawn(job: ThumbJob, key: string, keeper?: ThumbKeeper): Promise<string | undefined> {
    return this.ask(job, key, this.queue, (blob, keep, whole) => {
      if (blob && whole) keeper?.drew(job, blob);
      return this.hold(key, blob, keep);
    });
  }

  private hold(key: string, blob: Blob | undefined, keep: boolean): string | undefined {
    const url = blob && URL.createObjectURL(blob);
    this.inflight.delete(key);
    if (url && keep) {
      this.cache.set(key, url);
      while (this.cache.size > MAX_ENTRIES) {
        const first = this.cache.keys().next().value as string;
        const u = this.cache.get(first);
        if (u) URL.revokeObjectURL(u);
        this.cache.delete(first);
      }
    }
    return url;
  }

  private ask<T>(
    job: ThumbJob,
    key: string,
    queue: { id: number; job: ThumbJob; key: string }[],
    then: (blob: Blob | undefined, keep: boolean, whole: boolean) => T,
  ): Promise<T> {
    const id = this.nextId++;
    const p = new Promise<T>((resolve) => {
      this.waiting.set(id, { resolve: (blob, keep, whole) => resolve(then(blob, keep, whole)) });
    });
    queue.push({ id, job, key });
    this.pump();
    return p;
  }

  /** One nobody waits for (services/thumbFill.ts): drawn once nothing is asked for. Undefined: not with all it needs. */
  async fill(job: ThumbJob): Promise<Blob | undefined> {
    if (!this.ensure()) return undefined;
    return this.ask(job, '', this.later, (blob, keep, whole) => (keep && whole ? blob : undefined));
  }

  private motions = new Map<number, (s: SlideParts | undefined) => void>();

  /** A slide taken apart, to play what moves on it (`SlidePlay`); the caller closes the pictures. */
  motion(job: ThumbJob): Promise<SlideParts | undefined> {
    const w = this.ensure();
    if (!w) return Promise.resolve(undefined);
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.motions.set(id, resolve);
      w.postMessage({ t: 'motion', id, job } satisfies ThumbIn);
    });
  }

  /** A picture of its own, not kept here: for print and the exports. */
  draw(job: ThumbJob): Promise<Blob | undefined> {
    if (!this.ensure()) return Promise.resolve(undefined);
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, { resolve });
      this.queue.push({ id, job, key: '' });
      this.pump();
    });
  }

  private fits = new Map<number, (fits: boolean) => void>();
  /**
   * Whether a text fits its box, as the screens lay it out. Without a worker, or when it is restarted meanwhile: true (the
   * drawn slide shows it all the same).
   */
  fit(text: TextObject, presentationId?: string): Promise<boolean> {
    const w = this.ensure();
    if (!w) return Promise.resolve(true);
    const id = this.nextId++;
    const fontScope = this.scopeOf(presentationId);
    return new Promise((resolve) => {
      this.fits.set(id, resolve);
      w.postMessage({ t: 'fit', id, text, ...(fontScope ? { fontScope } : {}) } satisfies ThumbIn);
    });
  }

  private pump(): void {
    const w = this.worker;
    if (!w) return;
    while (this.busy < 2 && this.queue.length) {
      const next = this.queue.pop()!;
      this.busy++;
      this.inWorker.set(next.id, { job: next.job, key: next.key });
      w.postMessage({ t: 'render', id: next.id, job: next.job } satisfies ThumbIn);
    }
    if (this.busy || !this.later.length) return;
    const next = this.later.shift()!;
    this.busy++;
    this.inWorker.set(next.id, { job: next.job, key: next.key });
    w.postMessage({ t: 'render', id: next.id, job: next.job } satisfies ThumbIn);
  }
}

export const thumbs = new Thumbs();

/**
 * Media-id to hash map for the pictures a slide draws (`drawnMediaIds`, the outputs' rule of design/27 §5):
 * its PowerPoint reference picture or imported page, then its image objects (only the operator's own on a
 * reference picture), a video by its poster.
 */
export function slideImages(slide: Slide, media: (id: string) => Media | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of drawnMediaIds(slide)) {
    const h = stillHash(media(id));
    if (h) out[id] = h;
  }
  return out;
}

/** How long `useThumb` waits before drawing a new thumbnail: `settleMs` while one is shown, else at once. */
export function thumbDelay(shown: boolean, settleMs: number | undefined): number {
  return shown && settleMs !== undefined && Number.isFinite(settleMs) && settleMs > 0 ? settleMs : 0;
}

/** React hook: a thumbnail URL for a slide once `visible` is true. */
export function useThumb(
  slide: Slide | undefined,
  opts: {
    look?: Look;
    isSong: boolean;
    bg?: string;
    media: (id: string) => Media | undefined;
    width?: number;
    /** The slide's presentation: drawn with its deck-embedded faces when it has some (B3). */
    presentationId?: string;
    /**
     * With a thumbnail shown, wait until the slide has not changed for this long before drawing the new one (the
     * editor's slide list while a slider is dragged or a chart's grid typed in: one thumbnail when the edit rests,
     * not one a frame; §4.10, d2-UX). The first thumbnail is drawn at once.
     */
    settleMs?: number;
  },
  visible: boolean,
): string | undefined {
  // A deck's own slides all at the size they are kept at, so that one drawing does for every list (design/52 §3).
  const small = opts.width ?? 320;
  const width = opts.presentationId && !opts.look && small <= THUMB_SIZE.width ? THUMB_SIZE.width : small;
  const fontScope = thumbs.scopeOf(opts.presentationId);
  const job: ThumbJob | undefined = slide
    ? {
        slide,
        look: opts.look,
        isSong: opts.isSong,
        bg: opts.bg,
        images: slideImages(slide, opts.media),
        width,
        height: Math.round((width * 9) / 16),
        ...(opts.presentationId ? { of: opts.presentationId } : {}),
        ...(fontScope ? { fontScope } : {}),
      }
    : undefined;
  const key = job ? thumbs.keyOf(job) : '';
  const [url, setUrl] = useState<string | undefined>(() => (key ? thumbs.peek(key) : undefined));
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency list
  useEffect(() => {
    if (!job) {
      // No slide any more (a media cue took the tile): the last slide's picture is not this one's.
      setUrl(undefined);
      return;
    }
    if (!visible) return;
    const hit = thumbs.peek(key);
    if (hit) {
      setUrl(hit);
      return;
    }
    let alive = true;
    const draw = () =>
      void thumbs.get(job).then((u) => {
        if (alive && u) setUrl(u);
      });
    const wait = thumbDelay(!!url, opts.settleMs);
    const timer = wait > 0 ? setTimeout(draw, wait) : undefined;
    if (!timer) draw();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [key, visible]);
  return job ? url : undefined;
}
