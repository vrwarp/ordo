import { readableText } from './readable.ts';
import type { TextObject, TextPara } from './schemas.ts';
import { replaceText } from './textEdit.ts';

/*
 * The split reveal (design/27 §9, M8; B4 "Split reveal into slides"): one rule for which paragraphs of a text
 * object are hidden (`TextPara.hidden`: laid out, not painted), the steps a reveal makes of a text, and the text
 * an audience-facing lyric-only band shows of a step (only the lines revealed). Pure; no stored field of its own.
 */

/** Steps one reveal makes at most: the paragraphs past the 50th step join the last one. */
export const MAX_REVEAL_STEPS = 50;
/** Paragraphs a text may have for a reveal (the schema's bound on `TextObject.paras`): past it, no steps. */
export const MAX_REVEAL_PARAS = 5000;

/** A text with its paragraph styles: what the reveal rules read. */
type ParaText = Pick<TextObject, 'text' | 'paras'>;

/**
 * Whether each paragraph is hidden (the M8 split reveal), as the renderer's itemize.ts resolves it: its own
 * `hidden`, else, for a soft paragraph (a line break inside one PowerPoint paragraph), the hidden state of the
 * paragraph it continues. Tolerant of a malformed `paras` (nulls, holes, any length).
 */
export function hiddenParas(o: Pick<TextObject, 'paras'>): boolean[] {
  const out: boolean[] = [];
  const paras = Array.isArray(o.paras) ? o.paras : [];
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    out.push(p?.hidden ?? (i > 0 && p?.soft === true ? out[i - 1]! : false));
  }
  return out;
}

/** Whether any paragraph of `o` is hidden: the readers' fast path (nothing to do for almost every text). */
export function hasHiddenParas(o: Pick<TextObject, 'paras'>): boolean {
  return Array.isArray(o.paras) && o.paras.some((p) => p?.hidden === true);
}

/**
 * The paragraph indexes of each step of a reveal of `o`, in order: a step is one paragraph with its soft
 * continuations (they follow their head, as `hiddenParas` does); empty paragraphs join the next step (the last
 * one at the end). At most `MAX_REVEAL_STEPS` steps: the later paragraphs join the last step. A text past
 * `MAX_REVEAL_PARAS` paragraphs is one step (no reveal). Ignores the hidden flags `o` already has.
 */
export function revealGroups(o: ParaText): number[][] {
  const lines = o.text.split('\n');
  if (lines.length > MAX_REVEAL_PARAS) return [lines.map((_, i) => i)];
  const paras = Array.isArray(o.paras) ? o.paras : [];
  const groups: number[][] = [];
  let pending: number[] = [];
  let cur: number[] | undefined;
  for (let i = 0; i < lines.length; i++) {
    const soft = i > 0 && paras[i]?.soft === true;
    if (soft) {
      // A soft line goes where the paragraph before it went.
      if (pending.at(-1) === i - 1 || !cur) pending.push(i);
      else cur.push(i);
      continue;
    }
    if (!lines[i]!.trim()) {
      pending.push(i);
      continue;
    }
    if (groups.length >= MAX_REVEAL_STEPS) {
      cur = groups.at(-1)!;
      cur.push(...pending, i);
    } else {
      cur = [...pending, i];
      groups.push(cur);
    }
    pending = [];
  }
  if (pending.length) {
    if (groups.length) groups.at(-1)!.push(...pending);
    else groups.push(pending);
  }
  return groups;
}

/**
 * `o` at step `k` of the reveal `groups` (`revealGroups`): the paragraphs of later steps get `hidden: true`, every
 * other paragraph loses `hidden`. Runs and the other paragraph styles are untouched; `paras` grows to the text's
 * paragraphs only as far as a hidden one needs. `o` itself when nothing changes.
 */
export function withRevealStep<T extends ParaText>(
  o: T,
  groups: readonly (readonly number[])[],
  k: number,
): T {
  const n = o.text.split('\n').length;
  if (n > MAX_REVEAL_PARAS) return o;
  const hide = new Set<number>();
  for (const g of groups.slice(Math.max(0, k) + 1)) for (const i of g) if (i >= 0 && i < n) hide.add(i);
  const old = Array.isArray(o.paras) ? o.paras : undefined;
  if (!hide.size && !old?.some((p) => p?.hidden !== undefined)) return o;
  const paras: (TextPara | null)[] = [];
  for (let i = 0; i < n; i++) {
    const p = old?.[i] ?? null;
    if (p === null) {
      paras.push(hide.has(i) ? { hidden: true } : null);
      continue;
    }
    const { hidden: _hidden, ...rest } = p;
    // A style left empty is the box default, as a missing entry is.
    paras.push(hide.has(i) ? { ...rest, hidden: true } : Object.keys(rest).length ? rest : null);
  }
  let end = paras.length;
  while (end > 0 && paras[end - 1] === null) end--;
  const out: T = { ...o };
  if (end) out.paras = paras.slice(0, end);
  else if (old) out.paras = [];
  else delete out.paras;
  return out;
}

/**
 * The text a lyric-only band shows of `o`: `readableText` (automatic numbers and bullets as text) without the
 * lines of hidden paragraphs. The labels are counted on the whole object first, so a verse number stays the one
 * the slide draws. `readableText(o)` itself when nothing is hidden.
 */
export function revealedText(o: ParaText): string {
  if (!hasHiddenParas(o)) return readableText(o);
  const hidden = hiddenParas(o);
  return readableText(o)
    .split('\n')
    .filter((_, i) => !hidden[i])
    .join('\n');
}

const revealedMemo = new WeakMap<object, unknown>();

/**
 * `o` without its hidden paragraphs (cut with `replaceText`, so runs stay on their letters; each kept paragraph
 * keeps its own style, a soft one whose paragraph went becoming a paragraph of its own). What a band draws of a
 * reveal step with formatting kept. `o` itself when nothing is hidden. Memoised per object.
 */
export function revealedObject<T extends ParaText>(o: T): T {
  if (!hasHiddenParas(o)) return o;
  const hit = revealedMemo.get(o);
  if (hit) return hit as T;
  const hidden = hiddenParas(o);
  const lines = o.text.split('\n');
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += l.length + 1;
  }
  let out: T = o;
  const kept: (TextPara | null)[] = [];
  let prevGone = false;
  for (let i = 0; i < lines.length; i++) {
    if (hidden[i]) {
      prevGone = true;
      continue;
    }
    const p = o.paras?.[i] ?? null;
    if (p && prevGone && p.soft) {
      const { soft: _soft, ...rest } = p;
      kept.push(rest);
    } else kept.push(p);
    prevGone = false;
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!hidden[i]) continue;
    const end = starts[i]! + lines[i]!.length;
    // The line with the break before it; the first line with the break after it (or alone, the whole text).
    out =
      i > 0
        ? replaceText(out, starts[i]! - 1, end, '')
        : replaceText(out, 0, Math.min(end + 1, out.text.length), '');
  }
  let n = kept.length;
  while (n > 0 && kept[n - 1] === null) n--;
  out = { ...out };
  if (n) out.paras = kept.slice(0, n);
  else delete out.paras;
  revealedMemo.set(o, out);
  return out;
}
