import type { CastTimer } from '@ordo/protocol/cast.ts';
import { type CountdownPainter, createCountdownPainter } from '@ordo/renderer/countdown/painter.ts';
import { watchSheets } from '@ordo/renderer/countdown/draw.ts';
import { type Budget, bytesOf, type Hold } from './budget.ts';

/** How often it is drawn: as often as this TV keeps up with, and at the least each second. */
const EVERY_MS = [66, 250, 1000] as const;
/**
 * What is drawn on a canvas is only asked of the graphics chip, and a slow one falls further and further behind, with the
 * slides after the countdown too. So after this many pictures it is waited for, and what they took is what counts.
 */
const TOGETHER = 4;
/** So many times that is looked at before a TV is found too slow. */
const LOOKED_AT = 3;
/** The two words of the laptop about one end differ by what the network took. */
const OFF_BY_MS = 400;
/** After its ending has played it is drawn once a second. */
const OVER_MS = 60_000;
/** Drawn often it is smaller, as whatever moves on a TV is (design/46 §5). */
const OFTEN = { w: 1280, h: 720 } as const;
const SELDOM = { w: 1920, h: 1080 } as const;

/**
 * A drawn countdown (design/38) on the TV: the outputs' own drawing of it, under the slide's words. What it needs in
 * pictures is not known before, up to some 45 MB: the caller makes nothing else ready meanwhile.
 */
export class Timer {
  private canvas: HTMLCanvasElement;
  private budget: Budget;
  private broken: () => void;
  private hold?: Hold;
  private timer?: CastTimer;
  private painter?: CountdownPainter;
  /** When it is at zero, by this page's clock. */
  private end = 0;
  private level = 0;
  private wait?: ReturnType<typeof setTimeout>;
  private began?: number;
  private since?: number;
  private drawn = 0;
  private took: number[] = [];
  private paused = false;
  private readonly probe = document.createElement('canvas').getContext('2d')!;
  private readonly sheets = new Set<OffscreenCanvas>();

  constructor(canvas: HTMLCanvasElement, budget: Budget, broken: () => void) {
    this.canvas = canvas;
    this.budget = budget;
    this.broken = broken;
  }

  get key(): string | undefined {
    return this.timer?.key;
  }

  /** Out of sight, in `ms`; the next `set` lets go of it. */
  fade(ms: number): void {
    this.canvas.style.transition = `opacity ${ms}ms linear`;
    this.canvas.style.opacity = '0';
  }

  /** Not drawn any more until the next `set`: nobody sees it. */
  pause(): void {
    this.paused = true;
    clearTimeout(this.wait);
  }

  private letGo(): void {
    clearTimeout(this.wait);
    this.paused = false;
    this.timer = this.painter = this.began = this.since = undefined;
    this.took = [];
    this.drawn = 0;
    this.level = 0;
    // Not left to the browser, which may take its time over it.
    for (const s of this.sheets) s.width = s.height = 0;
    this.sheets.clear();
    this.canvas.style.display = 'none';
    this.size(0, 0);
    this.hold?.close();
    this.hold = undefined;
  }

  private size(w: number, h: number): void {
    this.canvas.width = w;
    this.canvas.height = h;
  }

  set(t: CastTimer | undefined, ms = 0): void {
    const fresh = this.timer?.key !== t?.key;
    if (fresh) this.letGo();
    if (!t) return;
    this.timer = t;
    const end = performance.now() + t.left;
    if (fresh || Math.abs(end - this.end) > OFF_BY_MS) this.end = end;
    if (!fresh) {
      if (this.paused && this.painter) {
        this.paused = false;
        this.began = this.since = undefined;
        this.next();
      }
      return;
    }
    this.probe.canvas.width = this.probe.canvas.height = 1;
    this.hold = this.budget.ask('pieces', bytesOf(SELDOM.w, SELDOM.h));
    this.painter = this.hold && createCountdownPainter(t.scene, t.seed);
    if (!this.painter) {
      this.fail();
      return;
    }
    this.size(OFTEN.w, OFTEN.h);
    if (!this.draw()) return;
    const { style } = this.canvas;
    style.transition = '';
    style.opacity = '0';
    style.display = 'block';
    // The browser has to have seen it at nothing.
    void this.canvas.offsetWidth;
    if (ms) style.transition = `opacity ${ms}ms linear`;
    style.opacity = '1';
    this.next();
  }

  private fail(): void {
    const { timer } = this;
    this.letGo();
    // Known, so that the next word about it does not try again.
    this.timer = timer;
    this.broken();
  }

  /** The picture of now. False: it cannot be drawn. */
  private draw(): boolean {
    const now = performance.now();
    const left = this.end - now;
    try {
      watchSheets((s) => this.sheets.add(s));
      this.painter!.draw(
        this.canvas as unknown as OffscreenCanvas,
        { leftMs: Math.max(0, left), totalMs: this.timer!.total, sinceMs: Math.max(0, -left) },
        now,
        { coarse: this.level > 0 },
      );
      return true;
    } catch (e) {
      console.warn('ordo: the countdown could not be drawn', e);
      this.fail();
      return false;
    } finally {
      watchSheets(undefined);
    }
  }

  private next(): void {
    const now = performance.now();
    const left = this.end - now;
    const every = left < -OVER_MS ? 1000 : EVERY_MS[this.level]!;
    // Once a second: just after the numeral changes.
    const wait = every < 1000 ? every : left > 0 ? (left % 1000) + 10 : 1000;
    // At least half of the time is for everything else.
    const spent = this.began === undefined ? 0 : now - this.began;
    this.wait = setTimeout(
      () => requestAnimationFrame(() => this.tick()),
      Math.max(4, spent, every < 1000 ? wait - spent : wait),
    );
  }

  private tick(): void {
    if (!this.painter || this.paused) return;
    const now = performance.now();
    this.began = now;
    if (!this.draw()) return;
    if (++this.drawn % (this.level === EVERY_MS.length - 1 ? 1 : TOGETHER) === 0) {
      this.caughtUp();
      if (this.slower()) {
        this.size(SELDOM.w, SELDOM.h);
        // The canvas is empty after that, and the next picture is up to a second away.
        if (!this.draw()) return;
      }
    }
    this.next();
  }

  /** Waits until all that was asked of the graphics chip is done: a pixel can be read only then. */
  private caughtUp(): void {
    this.probe.drawImage(this.canvas, 0, 0, 1, 1, 0, 0, 1, 1);
    this.probe.getImageData(0, 0, 1, 1);
  }

  /** Less often from now on, where it took longer than it may. True: once a second, so it can be as large as the screen. */
  private slower(): boolean {
    const now = performance.now();
    if (this.since !== undefined) this.took.push((now - this.since) / TOGETHER);
    this.since = now;
    if (this.took.length < LOOKED_AT || this.level === EVERY_MS.length - 1) return false;
    const usual = [...this.took].sort((a, b) => a - b)[LOOKED_AT >> 1]!;
    this.took = [];
    if (usual <= EVERY_MS[this.level]! * 1.7 || this.end - now < -OVER_MS) return false;
    this.level++;
    this.since = undefined;
    return this.level === EVERY_MS.length - 1;
  }
}
