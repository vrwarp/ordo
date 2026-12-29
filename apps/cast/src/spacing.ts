/**
 * `letterSpacing` on a canvas for a browser without it (Chrome 90 on a Chromecast, design/46 §3): measured and drawn as
 * today's browsers do. The space comes after every letter with its marks, the last one included; letters keep their
 * kerning and are not joined ("fi"). Not for scripts whose letters join: `Drawer` leaves those to the laptop.
 */
type Ctx = CanvasRenderingContext2D;
type State = { now: number; saved: number[] };
type Letter = { text: string; x: number; m: TextMetrics };

/** Keeps two letters from being joined, and takes no room. */
const APART = '\u200c';
/** Less than this moves nothing: it is how the renderer asks for letters that are not joined. */
const TINY = 0.01;

/** By canvas: a canvas that is given a size starts anew, and its context with it. */
const states = new WeakMap<object, State>();
const stateOf = (c: Ctx): State => {
  let s = states.get(c.canvas);
  if (!s) states.set(c.canvas, (s = { now: 0, saved: [] }));
  return s;
};

/** False: this browser has it, or lacks what it takes to fill it in. */
export function fillInSpacing(): boolean {
  const { Segmenter } = Intl as { Segmenter?: typeof Intl.Segmenter };
  if (!Segmenter) return false;
  const letters = new Segmenter(undefined, { granularity: 'grapheme' });
  const split = (text: string) => Array.from(letters.segment(text), (s) => s.segment);
  let filled = false;
  for (const [context, canvas] of [
    ['CanvasRenderingContext2D', 'HTMLCanvasElement'],
    ['OffscreenCanvasRenderingContext2D', 'OffscreenCanvas'],
  ] as const) {
    const on = (globalThis as Record<string, unknown>)[context] as { prototype: Ctx } | undefined;
    const sized = (globalThis as Record<string, unknown>)[canvas] as { prototype: object } | undefined;
    if (!on || !sized || 'letterSpacing' in on.prototype) continue;
    fill(on.prototype, split);
    startsAnew(sized.prototype);
    filled = true;
  }
  return filled;
}

function fill(on: Ctx, split: (text: string) => string[]): void {
  const { save, restore, measureText, fillText, strokeText } = on;

  /** Each letter with its place from the left edge, and the width of all with their spaces. */
  const place = (c: Ctx, text: string, space: number): { letters: Letter[]; width: number } => {
    const all: Letter[] = [];
    let x = 0;
    let before: Letter | undefined;
    for (const t of split(text)) {
      const m = measureText.call(c, t);
      // What the pair takes beyond its second letter is the first one with its kerning.
      if (before) x += measureText.call(c, before.text + APART + t).width - m.width + space;
      before = { text: t, x, m };
      all.push(before);
    }
    return { letters: all, width: before ? x + before.m.width + space : 0 };
  };
  /** How far the left edge is left of the point the text is aligned to. */
  const lead = (c: Ctx, width: number): number => {
    const a = c.textAlign;
    const rtl = c.direction === 'rtl';
    if (a === 'center') return width / 2;
    return a === 'right' || a === (rtl ? 'start' : 'end') ? width : 0;
  };
  const left = <T>(c: Ctx, fn: () => T): T => {
    const a = c.textAlign;
    c.textAlign = 'left';
    try {
      return fn();
    } finally {
      c.textAlign = a;
    }
  };

  const drawn = (draw: typeof fillText) =>
    function (this: Ctx, text: string, x: number, y: number, most?: number): void {
      const space = stateOf(this).now;
      const s = String(text);
      if (most !== undefined) {
        draw.call(this, s, x, y, most);
        return;
      }
      if (!space) {
        draw.call(this, s, x, y);
        return;
      }
      if (Math.abs(space) < TINY) {
        draw.call(this, split(s).join(APART), x, y);
        return;
      }
      const { letters, width } = left(this, () => place(this, s, space));
      const from = x - lead(this, width);
      left(this, () => {
        for (const l of letters) if (l.text.trim()) draw.call(this, l.text, from + l.x, y);
      });
    };

  Object.assign(on, {
    save(this: Ctx) {
      const s = stateOf(this);
      s.saved.push(s.now);
      save.call(this);
    },
    restore(this: Ctx) {
      const s = stateOf(this);
      s.now = s.saved.pop() ?? s.now;
      restore.call(this);
    },
    fillText: drawn(fillText),
    strokeText: drawn(strokeText),
    measureText(this: Ctx, text: string): TextMetrics {
      const space = stateOf(this).now;
      const s = String(text);
      if (!space || !s) return measureText.call(this, s);
      const whole = measureText.call(this, split(s).join(APART));
      if (Math.abs(space) < TINY) return whole;
      const { letters, width } = left(this, () => place(this, s, space));
      const at = lead(this, width);
      const m: Record<string, number> = {};
      // Its fields are the prototype's: none would be copied.
      for (const k in whole) {
        const v = (whole as unknown as Record<string, unknown>)[k];
        if (typeof v === 'number') m[k] = v;
      }
      m.width = width;
      m.actualBoundingBoxLeft = at - Math.min(...letters.map((l) => l.x - l.m.actualBoundingBoxLeft));
      m.actualBoundingBoxRight = Math.max(...letters.map((l) => l.x + l.m.actualBoundingBoxRight)) - at;
      return m as unknown as TextMetrics;
    },
  });
  Object.defineProperty(on, 'letterSpacing', {
    configurable: true,
    get(this: Ctx) {
      return `${stateOf(this).now}px`;
    },
    set(this: Ctx, v: string) {
      const n = Number.parseFloat(v);
      if (Number.isFinite(n)) stateOf(this).now = n;
    },
  });
}

function startsAnew(canvas: object): void {
  for (const side of ['width', 'height']) {
    let at: object | null = canvas;
    while (at && !Object.getOwnPropertyDescriptor(at, side)) at = Object.getPrototypeOf(at) as object | null;
    const was = at && Object.getOwnPropertyDescriptor(at, side);
    if (!was?.get || !was.set) continue;
    const { set } = was;
    Object.defineProperty(canvas, side, {
      ...was,
      set(this: object, v: number) {
        states.delete(this);
        set.call(this, v);
      },
    });
  }
}

/** This page has it from here, for letters that do not join. */
export const SPACING_FILLED_IN = fillInSpacing();
