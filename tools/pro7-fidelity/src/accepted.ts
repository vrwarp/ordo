/**
 * Differences from ProPresenter that ordo keeps on purpose. A slide with one is drawn, scored and ratcheted, but in a list of
 * its own: its score says nothing about how faithful the import is, and must still not fall.
 *
 * Each is told from the document, or from the document and both pictures; never from a list of slides, which would keep
 * accepting a slide for whatever else goes wrong on it.
 */
import { parseRtf } from '@ordo/importers';
import type { Quad, SlideFacts } from './classify.ts';
import { INK_H, INK_W, type Plate } from './ink.ts';
import type { SlideDiagnosticSource } from './types.ts';

export type AcceptedReason = 'rtl-base' | 'overflow-cut' | 'chords';

export const ACCEPTED: readonly { reason: AcceptedReason; what: string; why: string }[] = [
  {
    reason: 'rtl-base',
    what: 'Arabic or Hebrew without `\\rtlpar`, with punctuation, digits or Latin words in it',
    why: 'ProPresenter lays it out left to right, which puts a full stop at the wrong end; ordo goes by the text',
  },
  {
    reason: 'overflow-cut',
    what: 'text taller or wider than its box, which the reference cuts at the edge',
    why: 'ordo draws the whole text: a lyric line cut in half is a fault of the slide, not something to copy',
  },
  {
    reason: 'chords',
    what: 'a chord chart with chords switched on',
    why: 'ordo has no chords on slides; the import says so',
  },
];

type Msg = Record<string, unknown>;
const obj = (v: unknown): Msg | undefined => (v && typeof v === 'object' ? (v as Msg) : undefined);
const num = (v: unknown, or = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : or);

const RTL_LETTER = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;
/** What the base direction can move: anything but right-to-left letters, their marks, and spaces. */
const MOVES =
  /[^\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{M}\s\p{Cf}]|[\u060c\u061b\u061f\u06d4]/u;

/** Whether the base direction shows in this text: a line with right-to-left letters and something else. */
export function baseDirectionShows(text: string): boolean {
  return text.split(/[\n\u2028\u2029\v]/).some((line) => RTL_LETTER.test(line) && MOVES.test(line));
}

/** The view ProPresenter cuts a text to, when it does; `own` is its element's among the boxes. */
export type CutBox = Quad & { own: number };

export type AcceptedFacts = {
  /** Reasons the document alone settles. */
  reasons: AcceptedReason[];
  /** Text boxes that may be cut; the pictures decide (`isCut`). */
  cuts: CutBox[];
  /** The boxes of the elements with text, to tell a spill from what stands beside it. */
  boxes: Quad[];
};

const quadOf = (el: Msg): Quad => {
  const b = obj(el.bounds);
  const o = obj(b?.origin);
  const s = obj(b?.size);
  return { x: num(o?.x), y: num(o?.y), w: num(s?.width), h: num(s?.height), rotation: num(el.rotation) };
};

/** Natural line height of the face the grown view is estimated with (Helvetica in ProPresenter), in em. */
const NATURAL = 1.2;

export function acceptedFacts(source: SlideDiagnosticSource, facts: SlideFacts): AcceptedFacts {
  const reasons = new Set<AcceptedReason>();
  const cuts: CutBox[] = [];
  const boxes: Quad[] = [];
  for (const se of (source.baseSlide?.elements as Msg[] | undefined) ?? []) {
    const el = obj(se.element);
    if (!el || el.hidden) continue;
    const box = quadOf(el);
    const text = obj(el.text);
    const rtf = text?.rtfData as Uint8Array | undefined;
    if (!text || !rtf?.length) continue;
    const at = obj(text.attributes);
    if (
      obj(text.chordPro)?.enabled &&
      ((at?.customAttributes as Msg[] | undefined) ?? []).some((c) => c.chord)
    )
      reasons.add('chords');
    const parsed = parseRtf(rtf);
    if (!parsed.text.trim()) continue;
    const own = boxes.push(box) - 1;
    if (!/\\rtlpar(?![a-z])/.test(Buffer.from(rtf).toString('latin1')) && baseDirectionShows(parsed.text))
      reasons.add('rtl-base');

    // The import clips a scrolling line itself, and a live text is not drawn.
    const scroller = obj(se.textScroller);
    if (scroller?.shouldScroll && !/UP|DOWN/.test(String(scroller.scrollingDirection ?? ''))) continue;
    if (facts.live.some((q) => q.x === box.x && q.y === box.y && q.w === box.w && q.h === box.h)) continue;
    if (text.scaleBehavior === 'SCALE_BEHAVIOR_ADJUST_CONTAINER_HEIGHT') {
      // The box grows to the text, so nothing is cut, but where the lines overlap: ProPresenter counts one natural line and
      // the reduced pitch of the others, and the first line's ascent stands above that.
      const para = obj(at?.paragraphStyle);
      const pitch = num(para?.lineHeightMultiple, 1);
      const lines = parsed.text.split('\n').length;
      const size = parsed.fontSizePt ?? num(obj(at?.font)?.size);
      if (lines < 2 || !(pitch > 0 && pitch < 0.8) || !size) continue;
      const step = pitch * NATURAL * size + num(para?.lineSpacing) + num(para?.paragraphSpacing);
      const h = (lines - 1) * step + NATURAL * size;
      cuts.push({ ...box, y: box.y + box.h / 2 - h / 2, h, own });
    } else cuts.push({ ...box, own });
  }
  return { reasons: [...reasons], cuts, boxes };
}

/** How far outside the box a spill is looked for, and the rim that belongs to neither side, in slide px. */
const REACH = 160;
const RIM = 4;
/** Samples (4 px² each) outside the box from which a text spills, and along its edge from which one was cut. */
const MIN_SPILL = 60;
const MIN_EDGE = 6;
/** Separate pieces along the edge: letters cut through leave many, the end of a strap or a rule one. */
const MIN_PIECES = 2;
/** What the reference may have outside, as a share of the spill: a cut leaves nothing. */
const MAX_REF_SPILL = 0.05;
/** Difference of a channel, of 255, that is a glyph and not a fill, a gradient or a smooth edge. */
const CONTRAST = 40;

const inside = (q: Quad, x: number, y: number, pad: number): boolean => {
  const t = (q.rotation * Math.PI) / 180;
  const dx = x - q.x - q.w / 2;
  const dy = y - q.y - q.h / 2;
  return (
    Math.abs(dx * Math.cos(t) - dy * Math.sin(t)) <= q.w / 2 + pad &&
    Math.abs(dx * Math.sin(t) + dy * Math.cos(t)) <= q.h / 2 + pad
  );
};

/** The middle of a pixel of the reduced plates, in slide px. */
const middle = (i: number): readonly [number, number] => [(i % INK_W) * 2 + 1, Math.floor(i / INK_W) * 2 + 1];

/** Whether two boxes share more than a strip of the smaller one, sampled on a grid. */
function overlap(a: Quad, b: Quad): boolean {
  const [small, large] = a.w * a.h <= b.w * b.h ? [a, b] : [b, a];
  let n = 0;
  const steps = [0.1, 0.3, 0.5, 0.7, 0.9];
  const t = (small.rotation * Math.PI) / 180;
  for (const i of steps)
    for (const j of steps) {
      const u = (i - 0.5) * small.w;
      const v = (j - 0.5) * small.h;
      const x = small.x + small.w / 2 + u * Math.cos(t) + v * Math.sin(t);
      const y = small.y + small.h / 2 - u * Math.sin(t) + v * Math.cos(t);
      if (inside(large, x, y, 0)) n++;
    }
  return n > steps.length ** 2 / 5;
}

/** Which pixels of a row along an edge stand out from its usual colour: glyphs do, a fill or a picture behind does not. */
function standOut(p: Plate, row: readonly number[]): boolean[] {
  const usual = [0, 1, 2, 3].map(
    (c) => row.map((i) => p[i * 4 + c]!).sort((a, b) => a - b)[row.length >> 1]!,
  );
  return row.map((i) => usual.some((v, c) => Math.abs(p[i * 4 + c]! - v) > CONTRAST));
}

/**
 * Whether the reference cuts at `box` a text ordo draws in full: on one side, ordo has something beyond the edge where the
 * reference is plain, the reference has nothing there that ordo has not, and the reference's glyphs run right up to that
 * edge. The last is what tells a cut from an import that sets the text too large or in the wrong place, where the reference's
 * text ends well inside. `others`: boxes of other texts; a row of one that has text in the reference is not looked at, and
 * nothing of one that lies over this box.
 */
export function isCut(box: Quad, others: readonly Quad[], ref: Plate, cand: Plate): boolean {
  const t = (box.rotation * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const over = others.filter((q) => overlap(box, q));
  const next = others.filter((q) => !over.includes(q));
  // The edges along u, the box's own x axis (top, bottom), and along v (left, right).
  for (const [axis, side, half, length] of [
    ['u', -1, box.h / 2, box.w / 2],
    ['u', 1, box.h / 2, box.w / 2],
    ['v', -1, box.w / 2, box.h / 2],
    ['v', 1, box.w / 2, box.h / 2],
  ] as const) {
    /** The pixels of the reduced plates along the edge, `away` px outside it. */
    const rowAt = (away: number): number[] => {
      const row: number[] = [];
      for (let along = -length; along <= length; along += 2) {
        const d = side * (half + away);
        const [u, v] = axis === 'u' ? [along, d] : [d, along];
        const x = cx + u * cos + v * sin;
        const y = cy - u * sin + v * cos;
        if (x >= 0 && y >= 0 && x < INK_W * 2 && y < INK_H * 2 && !over.some((q) => inside(q, x, y, RIM)))
          row.push(Math.floor(y / 2) * INK_W + Math.floor(x / 2));
      }
      return row;
    };
    let spill = 0;
    let atEdge = 0;
    let refSpill = 0;
    for (let away = RIM; away < REACH; away += 2) {
      const row = rowAt(away);
      if (!row.length) continue;
      const inRef = standOut(ref, row);
      const inCand = standOut(cand, row);
      const at = row.map(middle);
      const beside = next.filter((q) => at.some(([x, y], k) => inRef[k] && inside(q, x, y, RIM)));
      for (const [k, i] of row.entries()) {
        if (beside.some((q) => inside(q, at[k]![0], at[k]![1], RIM))) continue;
        const differs = [0, 1, 2, 3].some((c) => Math.abs(ref[i * 4 + c]! - cand[i * 4 + c]!) > CONTRAST);
        if (!differs) continue;
        if (!inRef[k]) {
          spill++;
          if (away <= RIM * 3) atEdge++;
        } else if (!inCand[k]) refSpill++;
      }
    }
    // A cut text goes on where the edge cuts it; what starts further out is something else.
    if (spill < MIN_SPILL || atEdge < MIN_EDGE || refSpill > spill * MAX_REF_SPILL) continue;
    // A little further in too: a link's outline is masked on the edge itself.
    for (let depth = 1; depth <= RIM * 2 + 1; depth += 2) {
      const row = rowAt(-depth).filter((i) => {
        const [x, y] = middle(i);
        return !next.some((q) => inside(q, x, y, 0));
      });
      if (!row.length) continue;
      const glyph = standOut(ref, row);
      const pieces = glyph.filter((g, k) => g && !glyph[k - 1]).length;
      if (pieces >= MIN_PIECES && glyph.filter(Boolean).length >= MIN_EDGE) return true;
    }
  }
  return false;
}

/** The accepted differences a slide shows, in the order of `ACCEPTED`. */
export function acceptedReasons(f: AcceptedFacts, ref: Plate, cand: Plate): AcceptedReason[] {
  const found = new Set(f.reasons);
  // A grown view stands inside its element's box: that box must not hide what spills from the view.
  const others = (c: CutBox) => f.boxes.filter((_, i) => i !== c.own);
  if (f.cuts.some((c) => isCut(c, others(c), ref, cand))) found.add('overflow-cut');
  return ACCEPTED.map((a) => a.reason).filter((r) => found.has(r));
}
