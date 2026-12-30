import { createMotionEngine, type MotionEngine } from '../motion/engine.ts';
import { MOTION_RECIPE, MOTION_START } from '../motion/size.ts';
import { type MotionScene, motionScene } from '../motion/spec.ts';
import {
  clamp,
  countdownDigits,
  countdownLayout,
  ctx,
  ease,
  faceOf,
  type Glyph,
  H,
  mix,
  type Slot,
  sheet,
  W,
} from './draw.ts';
import type { Frame, Scene } from './scene.ts';
import { SCENES } from './scenes.ts';

/** One moment of a countdown: the time left and the whole length, ms, and the time since zero (0 before it). */
export type CountdownMoment = { leftMs: number; totalMs: number; sinceMs: number };

export type DrawOpts = {
  /** For a slide list or an export: no change of a numeral half done, nothing remembered. */
  still?: boolean;
  /** Leave the numerals out: the picture under a screen's moving one, which must not show a time that is not true. */
  blank?: boolean;
  /** It is drawn about once a second: a numeral is there at once, no change of it half done. */
  coarse?: boolean;
  /** Wait for the graphics driver (one picture in a worker of its own) in place of a plain ground. */
  wait?: boolean;
};

const SKY = { width: 960, height: 540, divide: 1.5 };
/** The engine for the skies under two of the scenes, one for a worker. Null: this computer has no WebGL 2 for it. */
let skyEngine: { engine: MotionEngine; canvas: OffscreenCanvas } | null | undefined;
function sky(software: boolean): typeof skyEngine {
  if (skyEngine === undefined || skyEngine?.engine.lost()) {
    const canvas = new OffscreenCanvas(SKY.width, SKY.height);
    const engine = createMotionEngine(canvas, { ...SKY, software });
    skyEngine = engine ? { engine, canvas } : null;
  }
  return skyEngine;
}

type Memo = {
  ch?: string;
  id?: number;
  was?: string;
  wasId?: number;
  from: number;
  now?: Picture;
  before?: Picture;
};
type Picture = { c: OffscreenCanvas; tag: string };

/**
 * Draws one countdown timer (design/38). Everything in a picture follows from the time left, the seed and the length;
 * a painter only remembers which numeral a place had before, for the short change from one to the next, and what is too
 * dear to draw again. Undefined for a timer this build does not know.
 */
export function createCountdownPainter(
  sceneId: string,
  seed: number,
  software = false,
): CountdownPainter | undefined {
  const make = Object.hasOwn(SCENES, sceneId) ? SCENES[sceneId] : undefined;
  return make && new CountdownPainter(make(), Math.max(1, Math.floor(seed)), software);
}

export class CountdownPainter {
  private readonly scene: Scene;
  private readonly seed: number;
  /** Draw the sky without a graphics card too: right for one picture, far too slow for a moving one. */
  private readonly software: boolean;
  private readonly memo: Memo[] = [];
  private readonly recipe: MotionScene | undefined;
  private readonly skySheet: OffscreenCanvas | undefined;
  private lastSec = -1;

  constructor(scene: Scene, seed: number, software: boolean) {
    this.software = software;
    this.scene = scene;
    this.seed = seed;
    if (scene.sky) {
      const { sky: s } = scene;
      this.recipe = motionScene({ v: MOTION_RECIPE, sun: 0.5, x: 0, ...s, seed: s.seed + (seed - 1) * 101 });
      this.skySheet = sheet(SKY.width, SKY.height);
      const k = ctx(this.skySheet);
      k.fillStyle = s.colors[0];
      k.fillRect(0, 0, SKY.width, SKY.height);
    }
  }

  /**
   * Gets ready what the graphics driver must make first. True once the next picture is whole; a picture drawn before
   * is on a plain ground, with the right time on it.
   */
  ready(): boolean {
    if (!this.recipe) return true;
    const s = sky(this.software);
    return !s || s.engine.busy() || s.engine.prepare(this.recipe) !== 'compiling';
  }

  private drawSky(p: number, open: number, seconds: number, wait: boolean): void {
    const s = sky(this.software);
    const { recipe, scene, skySheet } = this;
    if (!s || !recipe || !skySheet || !scene.light) return;
    if (!wait && s.engine.busy()) return;
    const { sun, level } = scene.light(p);
    recipe.sun = sun;
    if (s.engine.prepare(recipe, wait) !== 'ready') return;
    if (!s.engine.draw(recipe, MOTION_START + seconds * 1000, level + open * (1 - level))) return;
    ctx(skySheet).drawImage(s.canvas, 0, 0);
  }

  /** Draws the moment onto `canvas`, whatever its size; `now` (ms, any steady clock) times a numeral's change. */
  draw(canvas: OffscreenCanvas, m: CountdownMoment, now: number, opts: DrawOpts = {}): void {
    const { scene: S, seed, memo } = this;
    const { still = false, blank = false } = opts;
    const g = ctx(canvas);
    const total = Math.max(1, m.totalMs / 1000);
    const left = clamp(m.leftMs / 1000, 0, total);
    const sec = Math.ceil(left - 1e-6);
    const since = Math.max(0, m.sinceMs);
    const layout = countdownLayout(Math.ceil(total), S.cell, S.colon);
    const digits = countdownDigits(sec, layout.hours);
    const px = S.px ?? Math.min((W * (S.wide ?? 0.84)) / layout.width, (H * (S.size ?? 0.4)) / 0.71);
    const width = layout.width * px;
    const x0 = (W - width) / 2;
    const base = S.base ?? (S.foot ? H * S.foot : H * (S.cy ?? 0.5) + 0.355 * px);
    const p = 1 - left / total;
    const t = (still ? 0 : total - left + since / 1000) + 60;
    // A screen that was away for a while, or draws one picture a second, shows the numeral as it is.
    const jumped = still || opts.coarse || Math.abs(sec - this.lastSec) > 1;
    this.lastSec = still ? -1 : sec;

    g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    if (this.skySheet) {
      this.drawSky(p, ease(since / 4000), t, opts.wait === true);
      g.drawImage(this.skySheet, 0, 0, W, H);
    }

    const units = [1, 10, 0, 60, 600, 0, 3600, 36000];
    const slots = layout.slots.map((s, i) => {
      const unit = units[layout.slots.length - 1 - i];
      const id = mix(seed, i, unit ? Math.floor(sec / unit) : 0);
      const o: Memo = still ? { from: -1e9 } : (memo[i] ??= { from: -1e9 });
      return { s, o: this.change(o, digits[i]!, id, jumped ? -1e9 : now) };
    });
    const glyph = (ch: string): Glyph => (S.glyphs ?? faceOf(S.face!))[ch]!;
    const ageOf = (o: Memo) => clamp((now - o.from) / S.change);
    const edge = (s: Slot, gl: Glyph) => x0 + (s.x + (s.w - gl.w) / 2) * px;
    const f: Frame = {
      p,
      total,
      sec,
      part: sec - left,
      since,
      t,
      seed,
      still,
      px,
      x0,
      width,
      base,
      slots: slots
        .filter(({ o }) => !blank || o.ch !== ':')
        .map(({ s, o }) => ({
          ch: blank ? ' ' : o.ch!,
          was: blank ? ' ' : (o.was ?? o.ch!),
          age: blank ? 1 : ageOf(o),
          x: x0 + s.x * px,
          w: s.w * px,
        })),
      placed: slots.map(({ s, o }) => ({ glyph: glyph(o.ch!), x0: edge(s, glyph(o.ch!)) })),
      gone: S.gone?.(since) ?? 0,
      glyph,
    };
    S.back?.(g, f);
    g.save();
    if (S.front) {
      S.front(g, f, (k, draw) => {
        if (blank) return;
        for (const { s, o } of slots) {
          const age = ageOf(o);
          const one = (ch: string | undefined, a: number) => {
            if (!ch || a <= 0) return;
            const gl = glyph(ch);
            k.save();
            k.globalAlpha *= a;
            k.translate(edge(s, gl), base);
            k.scale(px, px);
            draw(k, gl, s);
            k.restore();
          };
          const same = o.was === o.ch;
          if (age < 1 && !same) one(o.was, 1 - ease(age));
          one(o.ch, same ? 1 : ease(age));
        }
      });
    } else if (!blank) {
      for (const { s, o } of slots) {
        const age = ageOf(o);
        const at = [x0 + (s.x - 0.08) * px, base - 0.81 * px] as const;
        const same = o.was === o.ch;
        if (!S.drawn && age < 1 && o.was && !same) {
          g.globalAlpha = (1 - f.gone) * (1 - ease(age));
          g.drawImage(this.picture(o, 'before', o.was, o.wasId!, s, px, 1), ...at);
        }
        g.globalAlpha = (1 - f.gone) * (S.drawn || same ? 1 : ease(age));
        g.drawImage(this.picture(o, 'now', o.ch!, o.id!, s, px, S.drawn ? age : 1), ...at);
      }
      g.globalAlpha = 1;
    }
    if (!blank) S.over?.(g, f);
    g.restore();
  }

  /** Notes what stands in a place now; `from` is when it changed, or long ago for a numeral that is just there. */
  private change(o: Memo, ch: string, id: number, from: number): Memo {
    if (o.ch !== ch || o.id !== id) {
      o.was = o.ch;
      o.wasId = o.id;
      o.from = o.ch === undefined ? -1e9 : from;
      o.ch = ch;
      o.id = id;
    }
    return o;
  }

  /** One numeral drawn by the scene's `digit`, kept until it changes. */
  private picture(
    o: Memo,
    key: 'now' | 'before',
    ch: string,
    id: number,
    s: Slot,
    px: number,
    drawn: number,
  ): OffscreenCanvas {
    const { scene: S } = this;
    const tag = `${ch}|${id}|${px}|${drawn}`;
    const kept = o[key];
    if (kept?.tag === tag) return kept.c;
    const w = Math.ceil((s.w + 0.16) * px);
    const h = Math.ceil(0.92 * px);
    const c = kept?.c.width === w && kept.c.height === h ? kept.c : sheet(w, h);
    const k = ctx(c);
    k.reset();
    const gl = (S.glyphs ?? faceOf(S.face!))[ch]!;
    k.setTransform(px, 0, 0, px, (0.08 + (s.w - gl.w) / 2) * px, 0.81 * px);
    S.digit?.(k, gl, ch, id, drawn);
    o[key] = { c, tag };
    return c;
  }
}
