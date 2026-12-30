import './shim.ts';
import { SPACING_FILLED_IN } from './spacing.ts';
import { LOGICAL_WIDTH, LOOK_MAIN, type Slide, slideAtStep } from '@ordo/domain';
import { castPlanes } from '@ordo/domain/castPlanes.ts';
import type { CastPicture, CastShot } from '@ordo/protocol/cast.ts';
import {
  type BuildPart,
  clampSlide,
  drawableContent,
  drawImageFit,
  type DrawnSprite,
  drawSprite,
  type ImageLookup,
  lineRect,
  planBuild,
  rasterSlide,
  shapeDrawersWanted,
  type Reach,
  slideReach,
  spriteRect,
  withFontScope,
} from '@ordo/renderer';
import { splitFrame } from '@ordo/renderer/frame.ts';
import { spriteCache } from '@ordo/renderer/spritecache.ts';
import { limitOutlines } from '@ordo/renderer/text/fonts.ts';
import { registerWordArtLoader } from '@ordo/renderer/text/warpLoader.ts';
import { slideUnitsLeft, unitCache } from '@ordo/renderer/units.ts';
// The outputs' slide prepare steps: a TV draws what they draw.
import { prepareSlides } from '../../output/src/prepare/index.ts';
import '../../output/src/prepare/tables.ts';
import '../../output/src/prepare/units.ts';
import { type Budget, bytesOf, type Hold, SHARES, type Share } from './budget.ts';
import { Fonts } from './fonts.ts';
import { type Hub, NotThere } from './hub.ts';
import { closable } from './photo.ts';

const MB = 1024 * 1024;
/** What the renderer keeps for itself: together the budget's share for it. */
export const RENDERER = { units: 10 * MB, sprites: 4 * MB, outlines: 2 * MB } as const;
/** The TV shows 1080p. */
export const FULL = { w: 1920, h: 1080 } as const;
/** A slide that takes longer than this is one for the laptop (design/46 §8). */
export const SLOW_MS = 3000;
/** A build's pieces take half of their share: the slide that is up and the next one each have one. */
const PARTS_BYTES = SHARES.pieces / 2;
/** The next slide and a build's pieces are made smaller where there is no room, down to this. */
const LEAST = 1 / 3;

/** The TV cannot draw this slide: the laptop is to do it. */
export class Cannot extends Error {}
/** It is not wanted any more. */
export class Stale extends Error {}

/** A picture on the TV, with the room it takes. */
export type Pic = { bitmap: ImageBitmap; hold: Hold };
export function letGo(p: Pic | undefined): void {
  p?.bitmap.close();
  p?.hold.close();
}

/** A slide as it was read from the hub. */
export type Read = { text: string; slide: Slide };

/** A slide drawn, not yet up. */
export type Made = {
  key: string;
  shot: CastShot;
  /** What is under a moving background: the same on every slide that has it, so the screen keeps it. */
  ground?: string;
  /** All of the slide, or what is below a video on it; what of a build never moves. */
  under?: Pic;
  /** What is above the video. */
  over?: Pic;
  parts: { list: BuildPart<ImageBitmap>[]; holds: Hold[] };
  /** It is up, or about to be: not spare any more. */
  keep(): void;
  close(): void;
};

/** A video, a moving background or a countdown shows: nothing else moves then (design/46 §6). */
export const plain = (s: CastShot): boolean => !!s.clip?.box || !!s.timer;

/** The same key: the same pictures. */
export function keyOf(shot: CastShot, text: string, round: number): string {
  const { bg, photos, drawn, clipOf, bare } = shot;
  if (drawn) return JSON.stringify([shot.slide, drawn]);
  // A build is played by its pieces; where something plays, each step is a picture of its own.
  const step = plain(shot) ? (shot.step?.n ?? -1) : shot.step ? -2 : -1;
  return JSON.stringify([
    shot.slide,
    shot.fonts,
    round,
    bare ? 1 : 0,
    bg,
    photos,
    plain(shot) ? (clipOf ?? 1) : 0,
    step,
    text,
  ]);
}

const look = LOOK_MAIN;
const breath = () => new Promise<void>((r) => setTimeout(r, 0));

/** Draws slides with the outputs' renderer, within the budget. One at a time: the caller waits for each. */
export class Drawer {
  readonly fonts: Fonts;
  /** Goes up when what was drawn before is not right any more. */
  round = 0;
  private hub: Hub;
  private budget: Budget;
  private paper = new OffscreenCanvas(1, 1);
  private ctx: OffscreenCanvasRenderingContext2D;
  /** The photos of the last slide: the next one often has the same background. */
  private photos = new Map<string, Pic>();
  private reads = new Map<string, Promise<Read>>();

  constructor(hub: Hub, budget: Budget, late: () => void) {
    this.hub = hub;
    this.budget = budget;
    // As the outputs draw: without the GPU.
    this.ctx = this.paper.getContext('2d', { willReadFrequently: true })!;
    this.fonts = new Fonts(hub, () => {
      this.round++;
      late();
    });
    budget.ask('text', RENDERER.units + RENDERER.sprites + RENDERER.outlines);
    unitCache.limit(RENDERER.units);
    spriteCache.limit(RENDERER.sprites);
    limitOutlines({ face: RENDERER.outlines, total: RENDERER.outlines });
    registerWordArtLoader();
  }

  /** The slide's own text decides whether a new version of the deck changed it. */
  read(shot: CastShot): Promise<Read> {
    if (shot.drawn || shot.bare) return Promise.resolve({ text: '', slide: { id: shot.slide, objects: [] } });
    const of = `${shot.rev}|${shot.slide}`;
    let got = this.reads.get(of);
    if (!got) {
      got = this.hub.text(`slides/${encodeURIComponent(shot.slide)}?rev=${shot.rev}`).then(
        (text) => ({ text, slide: JSON.parse(text) as Slide }),
        (e) => {
          this.reads.delete(of);
          // The hub has no such slide for a TV, or not that version of it any more; the laptop has it.
          throw e instanceof NotThere && e.why === 'gone' ? new Cannot('not at the hub') : e;
        },
      );
      this.reads.set(of, got);
      while (this.reads.size > 2) this.reads.delete(this.reads.keys().next().value!);
    }
    return got;
  }

  /**
   * Makes the pictures of a shot. `spare`: it is the next slide, which goes when something else needs the room, and may be
   * smaller. `stale`: asked between two steps of the work.
   */
  async make(
    shot: CastShot,
    { text, slide }: Read,
    o: { spare?: (m: Made) => void; stale: () => boolean },
  ): Promise<Made> {
    let open = true;
    const holds: Hold[] = [];
    const made: Made = {
      key: keyOf(shot, text, this.round),
      shot,
      ...(plain(shot) && !shot.clipOf && !shot.drawn
        ? { ground: JSON.stringify([shot.bg, shot.bg && shot.photos[shot.bg]]) }
        : {}),
      parts: { list: [], holds },
      keep: () => {
        for (const h of [made.under?.hold, made.over?.hold, ...holds]) h?.keep();
      },
      close: () => {
        // Again where it was let go of while a picture of it was on its way.
        open = false;
        letGo(made.under);
        letGo(made.over);
        made.under = made.over = undefined;
        for (const p of made.parts.list) p.bitmap.close();
        for (const h of holds) h.close();
        made.parts.list.length = holds.length = 0;
      },
    };
    const spare = o.spare;
    const goes =
      spare &&
      (() => {
        made.close();
        spare(made);
      });
    const check = () => {
      if (o.stale() || !open) throw new Stale();
    };
    try {
      if (shot.drawn) {
        made.under = await this.decoded(shot.drawn.under, 'slides', goes);
        check();
        if (shot.drawn.over) made.over = await this.decoded(shot.drawn.over, 'pieces', goes);
        check();
        return made;
      }
      await this.paint(made, slide, shot, goes, check);
      check();
      return made;
    } catch (e) {
      made.close();
      if (e instanceof Stale || e instanceof Cannot || e instanceof NotThere) throw e;
      // What the renderer fails on, for whatever reason.
      throw new Cannot(String(e));
    } finally {
      this.size(0, 0);
    }
  }

  private async paint(
    made: Made,
    slide: Slide,
    shot: CastShot,
    goes: (() => void) | undefined,
    check: () => void,
  ): Promise<void> {
    if (spaced(slide) && (!('letterSpacing' in this.ctx) || (SPACING_FILLED_IN && joined(slide))))
      throw new Cannot('letter spacing');
    // More than an output draws at once: it has its own ways for such a slide, which a TV has no memory for.
    if (splitFrame(slide, 1)) throw new Cannot('too much on it');
    const scope = await this.fonts.ready(shot.rev, shot.fonts, slide);
    check();
    const images = await this.load(shot, check);

    // From here on it is the TV that is slow, not the network.
    const began = performance.now();
    let waited = 0;
    const onTime = () => {
      check();
      if (performance.now() - began - waited > SLOW_MS) throw new Cannot('slow');
    };
    const step = async () => {
      onTime();
      await breath();
      onTime();
    };
    const missing = await prepareSlides(
      { slides: [slide], scale: FULL.w / LOGICAL_WIDTH, look, ...(scope ? { fontScope: scope } : {}) },
      {
        read: async (hash) => {
          const t = performance.now();
          try {
            return await this.hub.file(hash);
          } finally {
            waited += performance.now() - t;
          }
        },
        slice: async (fn) => {
          const r = fn();
          await step();
          return r;
        },
        check: onTime,
      },
    );
    if (missing.length) throw new Cannot('a file of it is missing');
    const { objects } = drawableContent(clampSlide(slide));
    // Its table or bent words would be drawn as an older ordo draws them.
    if (shapeDrawersWanted(objects).length) throw new Cannot('a part of the renderer did not load');
    // Shapes that would be drawn simpler than they are.
    if (slideUnitsLeft(objects, FULL.w / LOGICAL_WIDTH).some((w) => w !== 'nowhere'))
      throw new Cannot('too heavy');

    const background = (c: OffscreenCanvasRenderingContext2D, w: number) => {
      c.fillStyle = '#000';
      c.fillRect(0, 0, c.canvas.width, c.canvas.height);
      const bg = shot.bg ? images(shot.bg) : undefined;
      if (bg) drawImageFit(c, bg, { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, w / LOGICAL_WIDTH, 'cover');
    };
    const draw = (c: OffscreenCanvasRenderingContext2D, s: Slide, scale: number) =>
      withFontScope(scope, () => rasterSlide(c, s, look, scale, images, { isSong: false }));

    const plan = shot.step && !plain(shot) ? planBuild(slide) : null;
    const now = plain(shot) && shot.step ? slideAtStep(slide, shot.step.n) : slide;
    const { under, over } = castPlanes(
      now,
      plain(shot) ? (shot.clipOf ? { of: shot.clipOf } : {}) : undefined,
    );
    const frame = (share: Share, fn: (c: OffscreenCanvasRenderingContext2D, w: number) => void): Pic => {
      const room = this.budget.picture(share, FULL.w, FULL.h, goes ? { least: LEAST, letGo: goes } : {});
      if (!room) throw new Cannot('no room');
      try {
        fn(this.size(room.w, room.h), room.w);
        return { bitmap: this.paper.transferToImageBitmap(), hold: room.hold };
      } catch (e) {
        room.hold.close();
        throw e;
      }
    };
    made.under = frame('slides', (c, w) => {
      background(c, w);
      draw(c, plan ? plan.base : under, w / LOGICAL_WIDTH);
    });
    await step();
    if (over) made.over = frame('pieces', (c, w) => draw(c, over, w / LOGICAL_WIDTH));
    if (!plan) return onTime();

    // The pieces of a build, each as small as it is; all of them together have their share.
    let k = 1;
    const reaches: Reach[] = [];
    let bytes = 0;
    for (const p of plan.parts) {
      const r = withFontScope(scope, () => slideReach(this.ctx, p.slide, { scale: 1, look, isSong: false }));
      reaches.push(r);
      const at = spriteRect(r, 1, FULL.w, FULL.h) ?? FULL;
      bytes += bytesOf(at.w, at.h);
    }
    if (bytes > PARTS_BYTES) k = Math.sqrt(PARTS_BYTES / bytes);
    for (; ; k *= 0.8) {
      if (k < LEAST) throw new Cannot('no room');
      const W = Math.round(FULL.w * k);
      const H = Math.round(FULL.h * k);
      const all = plan.parts.length;
      for (let i = 0; i < all; i++) {
        const p = plan.parts[i]!;
        let hold: Hold | undefined;
        const full = made.parts.holds.reduce((n, h) => n + h.bytes, 0);
        let d: DrawnSprite<ImageBitmap>;
        try {
          d = drawSprite(
            (w, h) => {
              hold?.close();
              hold = undefined;
              // Its own room is for its other pieces, not to be let go of for this one.
              if (full + bytesOf(w, h) <= PARTS_BYTES) hold = this.budget.ask('pieces', bytesOf(w, h), goes);
              check();
              return this.size(hold ? w : 1, hold ? h : 1);
            },
            () => this.paper.transferToImageBitmap(),
            W,
            H,
            spriteRect(reaches[i]!, k, W, H),
            (c) => draw(c as OffscreenCanvasRenderingContext2D, p.slide, k),
          );
        } catch (e) {
          hold?.close();
          throw e;
        }
        if (!hold) {
          d.bitmap.close();
          break;
        }
        made.parts.holds.push(hold);
        const l = p.lines;
        const own = l && withFontScope(scope, () => lineRect(this.ctx, l.of, l.from, l.to));
        const at = [d.x / k, d.y / k, d.bitmap.width / k, d.bitmap.height / k] as const;
        made.parts.list.push({
          bitmap: d.bitmap,
          x: at[0],
          y: at[1],
          w: at[2],
          h: at[3],
          box: p.box ? [...p.box, ...(own ?? [])] : at,
          fx: p.fx,
        });
        await step();
      }
      if (made.parts.list.length === all) break;
      for (const p of made.parts.list) p.bitmap.close();
      for (const h of made.parts.holds) h.close();
      made.parts.list.length = 0;
      made.parts.holds.length = 0;
    }
  }

  /** The one canvas slides are drawn on, cleared, at this size. */
  private size(w: number, h: number): OffscreenCanvasRenderingContext2D {
    this.paper.width = w;
    this.paper.height = h;
    return this.ctx;
  }

  private async decoded(p: CastPicture, share: Share, goes?: () => void): Promise<Pic> {
    const [name, w, h] = p;
    const file = await this.file(name);
    const room = this.budget.picture(share, w, h, goes ? { least: LEAST, letGo: goes } : {});
    if (!room) throw new Cannot('no room');
    return { bitmap: await this.decode(file, w, room), hold: room.hold };
  }

  private async file(name: string): Promise<Blob> {
    try {
      return await this.hub.picture(name);
    } catch (e) {
      // The hub let it go for newer ones: the laptop leaves it there again.
      throw e instanceof NotThere && e.why === 'gone' ? new NotThere('file') : e;
    }
  }

  private async decode(
    file: Blob,
    w: number,
    room: { hold: Hold; w: number; h: number },
  ): Promise<ImageBitmap> {
    try {
      return closable(
        room.w === w
          ? await createImageBitmap(file)
          : await createImageBitmap(file, {
              resizeWidth: room.w,
              resizeHeight: room.h,
              resizeQuality: 'medium',
            }),
      );
    } catch {
      room.hold.close();
      throw new NotThere('file');
    }
  }

  /** The photos of a slide, one after the other; those of the one before that it has not go first. */
  private async load(shot: CastShot, check: () => void): Promise<ImageLookup> {
    const names = new Map(Object.entries(shot.photos).map(([id, p]) => [id, p[0]]));
    const wanted = new Set(names.values());
    for (const [name, p] of this.photos)
      if (!wanted.has(name)) {
        this.photos.delete(name);
        letGo(p);
      }
    for (const [name, w, h] of Object.values(shot.photos)) {
      if (this.photos.has(name)) continue;
      const file = await this.file(name);
      check();
      const room = this.budget.picture('photos', w, h, { least: LEAST });
      if (!room) throw new Cannot('no room for its photos');
      this.photos.set(name, { bitmap: await this.decode(file, w, room), hold: room.hold });
      check();
    }
    // One the laptop does not have is left out, as on every screen.
    return (id) => {
      const name = names.get(id);
      return name === undefined ? undefined : this.photos.get(name)?.bitmap;
    };
  }
}

/** Letters set apart or together. */
function spaced(slide: Slide): boolean {
  return /"letterSpacing":-?(?:0\.0*[1-9]|[1-9])/.test(JSON.stringify(slide));
}

/** Scripts whose letters take their form from the ones next to them, or that run right to left: not letter by letter. */
function joined(slide: Slide): boolean {
  const all = JSON.stringify(slide);
  return (
    /[\u0590-\u109f\u1700-\u18af\ua800-\uabff\ufb1d-\ufdff\ufe70-\ufeff]|[\ud802\ud803\ud804-\ud806\ud83a\ud83b]/.test(
      all,
    ) || /"(?:direction":"rtl"|rtl":true)/.test(all)
  );
}
