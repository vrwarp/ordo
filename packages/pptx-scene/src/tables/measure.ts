import type { FaceMetrics, FaceSource } from '../metrics.ts';
import type { Frame, Para, RunStyle, TextBody } from '../ir.ts';
import { scriptClasses, scriptFallbacks, substituteOf } from '../fontmap.ts';
import { DEFAULT_FONT } from '@ordo/domain/defaults.ts';
import { cleanLang, codePoints, estimate, familyOf, firstScript, has, scriptOf } from './scripts.ts';
import { clamp } from './units.ts';
import { loAscent, loLineHeight, type LoLines, loSizePt, mm100 } from './office-lines.ts';
import { lenPx, ptPx } from '../frame.ts';
import { asianGapsOf } from '../asian-gaps.ts';
import { breakOpportunities } from '@ordo/renderer/text/breaks.ts';

/** Single line spacing of the office line model: 1.2 × the font size. */
const SINGLE_LINE = 1.2;

/** Raised and lowered runs are drawn at this share of their size (design/27 §6 step 7). */
const SHIFTED_SIZE = 0.58;

/**
 * One laid-out line: its largest unshifted size (px and pt), the face that size draws in, whether it draws
 * anything, and the faces its characters of that size draw in with their size (`parts`: LibreOffice's line
 * is as tall as its tallest portion's ascent and descent, `loLayout`).
 */
interface LaidLine {
  px: number;
  pt: number;
  face: FaceMetrics | undefined;
  glyphs: boolean;
  parts: { pt: number; face: FaceMetrics | undefined }[];
}

/** A text block: its height and its lines' baselines from its top (lines with text only). */
export interface Block {
  height: number;
  baselines: number[];
}

/** A paragraph's lines (`Measure.lines`). */
interface LaidPara {
  lines: LaidLine[];
  /** The paragraph's main size (its first unshifted run, else its first run, else its end mark). */
  F: number;
  Fpt: number;
  mainFace: FaceMetrics | undefined;
  /** An a:br ends it: one more line, as tall as the end mark. */
  trailingBreak: boolean;
  endFace: FaceMetrics | undefined;
}

/**
 * The scripts whose fallback face `Measure` asks for (`FaceSource.script`): Han, Kana and Hangul, drawn glyph
 * by glyph (no joining, no reordering), so their advances measure a line. A shaped script (Arabic's joining
 * letters, Indic clusters) keeps the chain's faces or the estimate and the office model's spacing: measured
 * by its unshaped advances it wrapped a line early and took its face's line (the cec bible readings' Arabic
 * cells, 0.805 -> 0.741 against LibreOffice's rows).
 */
const GLYPH_SCRIPTS: ReadonlySet<string> = new Set(['Hani', 'Hira', 'Kana', 'Hang']);

/**
 * Text heights in logical px, in the office line model (design/27 §6 step 7), from the faces' advances and
 * pair kerning. `missing` collects the families measured with estimated widths.
 *
 * Lines break as the renderer breaks office text (M9: at `@ordo/renderer` text/breaks.ts
 * `breakOpportunities` with `office`, UAX#14 with Korean words kept whole, never before `)` `」` `,` `?` `・`
 * or after `(` `「`, plus LibreOffice's breaks UAX#14 forbids: after a hyphen before a digit, after the spaces
 * between a quotation mark and an opening bracket and before a '%' after a letter; a slash glued to its word
 * by whitespace up to 64 units before it, the a:br's '\n' not counted as whitespace), greedily: a word
 * that does not fit goes to the next line, cut between characters only when it is wider than a whole line.
 * A word is measured as the renderer measures one piece of it: advances plus the face's pair kerning
 * between characters of one run (so a word that fits once kerned is not cut; kerning across a space or a
 * style change is lost on both sides alike; across a break only the office rules make, inside a word, it is
 * kept unless the line ends there, as the renderer places the pieces).
 *
 * Faces (M9): a character is drawn by the first face of its run's chain that has it (the family, its metric
 * substitute, the script fallbacks, ordo's default face), else by the face the caller's fallback draws its
 * script in (`FaceSource.script`), as a browser falls back per glyph. LibreOffice instead draws a run's East
 * Asian or complex-script portion in one face, the first of the chain that has the portion's script, else
 * the script's fallback face (its font substitution asks for the language), weak characters (`③`, spaces)
 * included (`lines` with `lo`). A paragraph's lines are spaced by the face that draws its main run's script
 * (`spaceByFont`), not by a family that lacks it (fontconfig gives one for any name).
 */
export class Measure {
  readonly missing = new Set<string>();
  private readonly chains = new Map<string, FaceMetrics[]>();
  private readonly scripts = new Map<string, FaceMetrics | undefined>();

  private readonly frame: Frame;
  private readonly faces: FaceSource | undefined;

  constructor(frame: Frame, faces: FaceSource | undefined) {
    this.frame = frame;
    this.faces = faces;
  }

  /** The faces tried for a family, nearest first: its own, its metric substitute, `extra`, ordo's default. */
  private chain(family: string, bold: boolean, italic: boolean, extra: readonly string[]): FaceMetrics[] {
    const key = `${family}|${bold}|${italic}|${extra.join(',')}`;
    let c = this.chains.get(key);
    if (c) return c;
    c = [];
    const names: string[] = [];
    for (const n of [family, substituteOf(family), ...extra, DEFAULT_FONT])
      if (n && !names.some((m) => m.toLowerCase() === n.toLowerCase())) names.push(n);
    for (const n of names) {
      const f =
        this.faces?.(n, bold, italic) ??
        (bold || italic ? (this.faces?.(n, false, false) ?? undefined) : undefined);
      if (f) c.push(f);
    }
    if (!c.length) this.missing.add(family);
    this.chains.set(key, c);
    return c;
  }

  /**
   * The face the caller's fallback draws a script in (`FaceSource.script`), asked once per script, and only
   * for the scripts drawn glyph by glyph (`GLYPH_SCRIPTS`): a shaped script's advances do not measure its line.
   */
  private scriptFace(code: string | undefined): FaceMetrics | undefined {
    if (!code || !GLYPH_SCRIPTS.has(code) || !this.faces?.script) return undefined;
    if (this.scripts.has(code)) return this.scripts.get(code);
    let f: FaceMetrics | undefined;
    try {
      f = this.faces.script(code);
    } catch {
      f = undefined; // a source that throws has no face for it
    }
    const ok = f && typeof f.advance === 'function' ? f : undefined;
    this.scripts.set(code, ok);
    return ok;
  }

  /**
   * The face that draws text of a script (`code`, `sample` one of its characters) in a family: the first face
   * of the chain with `sample`, else the script's fallback face; the chain's first face when the text has no
   * fallback script (Latin) or no face has it.
   */
  private scriptFaceOf(
    family: string,
    bold: boolean,
    italic: boolean,
    extra: readonly string[],
    code: string | undefined,
    sample: number | undefined,
  ): FaceMetrics | undefined {
    const chain = this.chain(family, bold, italic, extra);
    if (code === undefined || sample === undefined) return chain[0];
    for (const f of chain) if (has(f, sample)) return f;
    return this.scriptFace(code) ?? chain[0];
  }

  /** The face a style's main script draws in, for line heights: of `text`'s first fallback script, if any. */
  private faceOf(s: RunStyle, cls: 'latin' | 'ea' | 'cs' = 'latin', text = ''): FaceMetrics | undefined {
    const [code, sample] = firstScript(text);
    return this.scriptFaceOf(familyOf(s, cls), s.bold, s.italic, [], code, sample);
  }

  /**
   * Space each paragraph's lines by the line height of the face that draws its main run's script
   * (`FaceMetrics.lineHeight`: Carlito's is 1.22 of the size where the office model's single spacing is 1.2;
   * Hangul by WenQuanYi Zen Hei 1.26 where the family a deck names is missing): a proportional spacing (single
   * included) is scaled by it, so the drawing spaces the cell's lines as LibreOffice draws them and
   * PowerPoint sizes them (measured: LibreOffice 24.2 draws a cell's lines of Liberation Sans 1.115 apart and
   * Carlito's 1.22; PowerPoint's new rows of 18 pt Calibri are 29.2 pt tall, 22 pt and the margins). Exact
   * spacing stays.
   */
  spaceByFont(body: TextBody): void {
    body.paras = body.paras.map((p) => {
      const ls = p.lineSpacing;
      if (ls && 'pts' in ls) return p;
      const main = p.runs.find((r) => r.kind !== 'break' && r.text.length && r.style.baseline === 0);
      const s = main?.style ?? p.end;
      const cls = main ? (scriptClasses(main.text).find((c) => c !== 'latin') ?? 'latin') : 'latin';
      const [code, sample] = firstScript(main?.text ?? '');
      let line: number | undefined;
      const face = this.scriptFaceOf(familyOf(s, cls), s.bold, s.italic, [], code, sample);
      if (code !== undefined && face?.lineHeight !== undefined) line = face.lineHeight;
      else
        for (const f of this.chain(familyOf(s, cls), s.bold, s.italic, []))
          if (f.lineHeight !== undefined) {
            line = f.lineHeight;
            break;
          }
      if (line === undefined || Math.abs(line - SINGLE_LINE) < 1e-6) return p;
      return { ...p, lineSpacing: { pct: clamp((ls?.pct ?? 1) * (line / SINGLE_LINE), 0, 13.2) } };
    });
  }

  /**
   * A code point's advance in em and the face it comes from (none: estimated): `first` (LibreOffice's portion
   * face) when it has it, then the chain, then the fallback face of the character's own script.
   */
  private glyph(
    cp: number,
    family: string,
    bold: boolean,
    italic: boolean,
    extra: readonly string[],
    first: FaceMetrics | undefined,
  ): { w: number; face: FaceMetrics | undefined } {
    const at = (f: FaceMetrics | undefined) => {
      const a = f?.advance(cp);
      return a !== undefined && Number.isFinite(a) && a >= 0 ? a : undefined;
    };
    const a0 = at(first);
    if (a0 !== undefined) return { w: a0, face: first };
    for (const f of this.chain(family, bold, italic, extra)) {
      const a = at(f);
      if (a !== undefined) return { w: a, face: f };
    }
    const sf = this.scriptFace(scriptOf(cp));
    const a1 = at(sf);
    if (a1 !== undefined) return { w: a1, face: sf };
    return { w: estimate(cp) * (bold ? 1.07 : 1), face: undefined };
  }

  /** The height a body's text takes laid out `widthPx` wide (without the body's top and bottom insets). */
  height(body: TextBody, widthPx: number): number {
    let h = 0;
    const last = body.paras.length - 1;
    body.paras.forEach((p, i) => {
      h += this.paraHeight(p, widthPx, i === 0, i === last);
    });
    return h;
  }

  /**
   * A body's text laid out `widthPx` wide as LibreOffice 24.2 sizes and draws it in a table cell (1/100
   * mm; the lines break as `height` breaks them): `height` the row's text height in `mode`, without the
   * insets and LibreOffice's extra 1/100 mm; `drawn` the block as drawn, with the face's own line heights
   * whatever `mode` (see `LoLines`), and its baselines (lines with text only, from the block's top). Call
   * it before `spaceByFont`, with the deck's own spacing. `gaps`: with LibreOffice's 1/4 em at each East
   * Asian/other boundary (`asian-gaps.ts`, rule G), added to the boundary character's advance in its own run.
   */
  loLayout(
    body: TextBody,
    widthPx: number,
    mode: LoLines,
    o: { gaps?: boolean } = {},
  ): { height: number; drawn: Block } {
    let h = 0;
    const drawn: Block = { height: 0, baselines: [] };
    const last = body.paras.length - 1;
    body.paras.forEach((p, i) => {
      const laid = this.lines(p, widthPx, loSizePt, true, o.gaps === true);
      const ls = p.lineSpacing;
      const pct = ls && 'pct' in ls ? Math.trunc(ls.pct * 100 + 1e-6) : 100;
      // A line's height and ascent: its tallest portion's ascent and descent (editeng's line metrics, each
      // portion in its own face), exact spacing sets the height, a proportion scales it (truncated); what is
      // added goes above the baseline, and a proportion under 100 % keeps the ascent within 80 % of the line
      // (editeng `ImpEditEngine::CreateLines`).
      const line = (parts: LaidLine['parts'], m: LoLines) => {
        let asc = 0;
        let desc = 0;
        for (const q of parts) {
          const a = loAscent(q.pt, q.face, m);
          asc = Math.max(asc, a);
          desc = Math.max(desc, loLineHeight(q.pt, q.face, m) - a);
        }
        const natural = asc + desc;
        if (ls && 'pts' in ls) {
          const height = mm100(ls.pts);
          return { height, ascent: Math.max(0, asc + height - natural) };
        }
        if (pct === 100) return { height: natural, ascent: asc };
        const height = Math.trunc((natural * pct) / 100);
        if (pct < 100) return { height, ascent: Math.min(asc, Math.trunc((height * 4) / 5)) };
        return { height, ascent: asc + height - natural };
      };
      const gap = (s: Para['spaceBefore']) =>
        s === undefined ? 0 : 'pts' in s ? mm100(s.pts) : Math.round(s.pct * mm100(largestPt(p)));
      if (i > 0) {
        h += gap(p.spaceBefore);
        drawn.height += gap(p.spaceBefore);
      }
      for (const l of laid.lines) {
        // A line is as tall as its own largest portions (editeng sizes each line by the portions on it, so a
        // smaller citation on a line of its own makes a short line); a line without one (spaces of a
        // shifted run only) as the paragraph's main size in its main face.
        const own = l.pt > 0 ? l.parts.filter((q) => q.pt === l.pt) : [];
        const parts = own.length ? own : [{ pt: laid.Fpt, face: laid.mainFace }];
        h += line(parts, mode).height;
        const d = line(parts, 'font');
        if (l.glyphs) drawn.baselines.push(drawn.height + d.ascent);
        drawn.height += d.height;
      }
      if (laid.trailingBreak) {
        const end = [{ pt: p.end.sizePt, face: laid.endFace }];
        h += line(end, mode).height;
        drawn.height += line(end, 'font').height;
      }
      if (i < last) {
        h += gap(p.spaceAfter);
        drawn.height += gap(p.spaceAfter);
      }
    });
    return { height: h, drawn };
  }

  /**
   * The block a body's text draws `widthPx` wide in ordo's office line model (logical px: the renderer's
   * `officeLine`), and its baselines (lines with text only, from the block's top). After `spaceByFont`.
   * `drawn` maps the runs' sizes to the sizes they are drawn at (`lines`).
   */
  layout(body: TextBody, widthPx: number, drawn: (pt: number) => number = (pt) => pt): Block {
    const raw = (pt: number) => ptPx(this.frame, pt);
    const px = (pt: number) => ptPx(this.frame, drawn(pt));
    const out: Block = { height: 0, baselines: [] };
    const last = body.paras.length - 1;
    body.paras.forEach((p, i) => {
      const laid = this.lines(p, widthPx, drawn);
      const ls = p.lineSpacing;
      const line = (F: number) => {
        const natural = SINGLE_LINE * F;
        if (ls && 'pts' in ls) return { height: raw(ls.pts), ascent: F + raw(ls.pts) - natural };
        const k = ls?.pct ?? 1;
        if (!(k > 0) || Math.abs(k - 1) < 1e-9) return { height: natural, ascent: F };
        const height = natural * k;
        return { height, ascent: k < 1 ? Math.min(F, 0.8 * height) : F + height - natural };
      };
      const gap = (s: Para['spaceBefore']) =>
        s === undefined ? 0 : 'pts' in s ? raw(s.pts) : s.pct * px(largestPt(p));
      if (i > 0) out.height += gap(p.spaceBefore);
      for (const l of laid.lines) {
        // As tall as the line's own largest unshifted run (the renderer's office model, lines.ts).
        const d = line(l.px > 0 ? l.px : laid.F);
        if (l.glyphs) out.baselines.push(out.height + d.ascent);
        out.height += d.height;
      }
      if (laid.trailingBreak) out.height += ls && 'pts' in ls ? raw(ls.pts) : SINGLE_LINE * px(p.end.sizePt);
      if (i < last) out.height += gap(p.spaceAfter);
    });
    return out;
  }

  private paraHeight(p: Para, widthPx: number, first: boolean, last: boolean): number {
    const px = (pt: number) => ptPx(this.frame, pt);
    const laid = this.lines(p, widthPx);
    const ls = p.lineSpacing;
    const pitch = (size: number) => (ls && 'pts' in ls ? px(ls.pts) : SINGLE_LINE * size * (ls?.pct ?? 1));
    let h = 0;
    for (const l of laid.lines) h += pitch(l.px > 0 ? l.px : laid.F);
    // A trailing a:br adds a line as tall as the end mark, single spaced (exact spacing applies).
    if (laid.trailingBreak) h += ls && 'pts' in ls ? px(ls.pts) : SINGLE_LINE * px(p.end.sizePt);
    const gap = (s: Para['spaceBefore']) =>
      s === undefined ? 0 : 'pts' in s ? px(s.pts) : s.pct * px(largestPt(p));
    if (!first) h += gap(p.spaceBefore);
    if (!last) h += gap(p.spaceAfter);
    return h;
  }

  /**
   * A paragraph's lines laid out `widthPx` wide (see the class comment). `drawn` maps a run's size to the
   * size it is drawn at (`loSizePt` for LibreOffice's layout): widths and `px` sizes follow it, `pt` stays
   * the deck's size. `lo`: each run's East Asian or complex-script portion in one face (LibreOffice's).
   * `gaps` (with `lo`): rule G's 1/4 em (`asianGapsOf`) added to the advance of the character before each East
   * Asian/other boundary, inside its run, so the character keeps the face its run's portion gives it.
   */
  private lines(
    p: Para,
    widthPx: number,
    drawn: (pt: number) => number = (pt) => pt,
    lo = false,
    gaps = false,
  ): LaidPara {
    const px = (pt: number) => ptPx(this.frame, drawn(pt));
    // The characters with their widths, sizes, whether they raise the line, and their offset in `text`.
    const chars: {
      w: number;
      /** The pair kerning in `w` across an office-only break before this character (0 elsewhere). */
      kern: number;
      size: number;
      pt: number;
      face: FaceMetrics | undefined;
      grow: boolean;
      space: boolean;
      wide: boolean;
      hard: boolean;
      at: number;
    }[] = [];
    const runs = p.runs;
    let text = '';
    for (const r of runs) text += r.kind === 'break' ? '\n' : r.text;
    const classes = scriptClasses(text);
    const lang = runs.find((r) => r.style.lang)?.style.lang;
    const fallbacks = scriptFallbacks(text, lang);
    // Rule G: the gap (pt) after each character before an East Asian/other boundary, by its last unit's offset.
    const gapPt = lo && gaps ? asianGapsOf(p) : undefined;
    // Where a line may end (the renderer's rule for office text: table cells are in the office line model,
    // so they break where LibreOffice breaks them): before `text[b]` for each b.
    // `officeOnly`: the breaks only the office rules make ('3:16-' / '17'), inside a word UAX#14 keeps whole:
    // the pair kerning across one is kept, as the renderer places the next piece on the same line, and is
    // taken off again when the line ends there (`kern`).
    const officeOnly = new Set<number>();
    // `glued`: the breaks after a slash LibreOffice's i#17155 rule drops, with where it moves them (breaks.ts).
    const glued = new Map<number, number>();
    const breaks = new Set(
      breakOpportunities(text, 0, text.length, cleanLang(lang), true, officeOnly, 0, glued),
    );
    let at = 0;
    for (const r of runs) {
      if (r.kind === 'break') {
        chars.push({
          w: 0,
          kern: 0,
          size: px(r.style.sizePt),
          pt: r.style.sizePt,
          face: undefined,
          grow: false,
          space: false,
          wide: false,
          hard: true,
          at,
        });
        at += 1;
        continue;
      }
      const s = r.style;
      const shifted = s.baseline !== 0;
      const size = px(s.sizePt) * (shifted ? SHIFTED_SIZE : 1);
      const spacing = px(s.spacingPt);
      // LibreOffice's portion faces: per script class, the face of the run's first fallback script.
      const [code, sample] = lo ? firstScript(r.text) : [undefined, undefined];
      const portion = (cls: 'latin' | 'ea' | 'cs') =>
        lo && cls !== 'latin' && code !== undefined
          ? this.scriptFaceOf(familyOf(s, cls), s.bold, s.italic, fallbacks, code, sample)
          : undefined;
      let prev: { cp: number; face: FaceMetrics | undefined; space: boolean; wide: boolean } | undefined;
      for (let i = 0; i < r.text.length; i++) {
        const code0 = r.text.codePointAt(i)!;
        const unit = code0 > 0xffff ? 2 : 1;
        const cls = classes[Math.min(at + i, classes.length - 1)] ?? 'latin';
        const family = familyOf(s, cls);
        const cp = code0 === 0x09 ? 0x20 : code0;
        const space = cp === 0x20;
        const wide = cls === 'ea';
        const first = portion(cls);
        // Capitals measured as drawn (one character may become two: 'ß' is 'SS'), at this offset.
        const shown = s.caps === 'none' ? [cp] : codePoints(String.fromCodePoint(cp).toUpperCase());
        let w = 0;
        let pairKern = 0;
        let face: FaceMetrics | undefined;
        for (const [k, c] of shown.entries()) {
          const g = this.glyph(c, family, s.bold, s.italic, fallbacks, first);
          w += g.w * size + spacing;
          face ??= g.face;
          // Pair kerning inside one piece of one run: not across a break opportunity (but across one only
          // the office rules make), not between faces.
          const cut = breaks.has(at + i);
          if (
            k === 0 &&
            prev?.face &&
            prev.face === g.face &&
            !(prev.space && !space) &&
            !prev.wide &&
            !wide &&
            (!cut || officeOnly.has(at + i))
          ) {
            const kern = g.face.kern?.(prev.cp, c) ?? 0;
            if (Number.isFinite(kern)) {
              w += kern * size;
              if (cut) pairKern = kern * size;
            }
          }
          prev = { cp: c, face: g.face, space, wide };
        }
        // Rule G's gap, as letter spacing on this character (once, after its last shown glyph).
        const gap = gapPt?.get(at + i + unit - 1);
        if (gap) w += px(s.spacingPt + gap) - spacing;
        chars.push({
          w,
          kern: pairKern,
          size: px(s.sizePt),
          pt: s.sizePt,
          face: face ?? first ?? this.faceOf(s, cls, r.text),
          grow: !shifted,
          space,
          wide,
          hard: false,
          at: at + i,
        });
        if (unit === 2) i++;
      }
      at += r.text.length;
    }
    const textRuns = runs.filter((r) => r.kind !== 'break' && r.text.length);
    const main = textRuns.find((r) => r.style.baseline === 0) ?? textRuns[0];
    const mainStyle = main ? main.style : p.end;
    const mainCls = main ? (scriptClasses(main.text).find((c) => c !== 'latin') ?? 'latin') : 'latin';

    // Greedy lines: break at the renderer's break opportunities, at a hard break, and cut a word wider
    // than a whole line between characters.
    const lines: LaidLine[] = [];
    const firstAvail = widthPx - lenPx(this.frame, p.marL + p.indent);
    const avail = widthPx - lenPx(this.frame, p.marL);
    let start = 0;
    let width = 0;
    let bp = -1; // a break opportunity: the line may end before chars[bp]
    let widthAtBp = 0;
    // A break before chars[gp] that LibreOffice's slash rule moves (`glued`), chars[gp] on the line: when it is
    // the line's last break before its width, the line ends at its whitespace, or is cut at the width when that
    // is at or before the line's start (the renderer's `slashBreak`).
    let gp = -1;
    const close = (end: number) => {
      let best = { px: 0, pt: 0, face: undefined as FaceMetrics | undefined };
      let glyphs = false;
      const parts: LaidLine['parts'] = [];
      for (let k = start; k < end; k++) {
        const c = chars[k]!;
        if (!c.space && !c.hard) glyphs = true;
        if (!c.grow) continue;
        if (c.size > best.px) best = { px: c.size, pt: c.pt, face: c.face };
        if (!c.hard && !parts.some((q) => q.pt === c.pt && q.face === c.face) && parts.length < 16)
          parts.push({ pt: c.pt, face: c.face });
      }
      lines.push({ ...best, glyphs, parts });
    };
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k]!;
      if (ch.hard) {
        close(k);
        start = k + 1;
        width = 0;
        bp = -1;
        gp = -1;
        continue;
      }
      const room = lines.length ? avail : firstAvail;
      if (!ch.space && k > start && breaks.has(ch.at)) {
        bp = k;
        widthAtBp = width;
      }
      if (!ch.space && width + ch.w > room + 0.01 && k > start) {
        const to = gp > bp ? glued.get(chars[gp]!.at)! : -1;
        let wi = k;
        if (to >= 0) while (wi > start && chars[wi - 1]!.at >= to) wi--;
        if (to >= 0 && (wi <= start || chars[wi]!.at !== to)) {
          close(k); // cut at the width: the moved break is at or before the line's start
          width = 0;
          start = k;
        } else if (to >= 0) {
          close(wi);
          width = 0;
          for (let q = wi; q < k; q++) width += chars[q]!.w;
          width -= chars[wi]!.kern;
          start = wi;
        } else if (bp > start) {
          close(bp);
          // The line after the break starts with chars[bp] alone: without the pair kerning across the break.
          width -= widthAtBp + chars[bp]!.kern;
          start = bp;
        } else {
          close(k);
          width = 0;
          start = k;
        }
        bp = -1;
        gp = -1;
      }
      if (!ch.space && k > start && glued.has(ch.at)) gp = k;
      width += ch.w;
    }
    const empty = !textRuns.length;
    if (empty) lines.length = 0;
    if (start < chars.length || empty || !lines.length) close(chars.length);
    return {
      lines,
      F: px(mainStyle.sizePt),
      Fpt: mainStyle.sizePt,
      mainFace: this.faceOf(mainStyle, mainCls, main?.text ?? ''),
      trailingBreak: !empty && runs[runs.length - 1]?.kind === 'break',
      endFace: this.faceOf(p.end),
    };
  }
}

/** A paragraph's largest run size in points (its end mark's when empty), for a percentage gap. */
function largestPt(p: Para): number {
  let pt = 0;
  for (const r of p.runs) if (r.kind !== 'break') pt = Math.max(pt, r.style.sizePt);
  return pt || p.end.sizePt;
}
