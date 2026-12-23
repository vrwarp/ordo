/** The feature tags the reference mode adds to `extractDeckSlideSources`' own: what its corpus has that the synthetic one has not. */
import type { Slide } from '@ordo/domain';
import type { SlideFacts } from './classify.ts';
import type { Pro7ReferenceTag, SlideDiagnosticSource } from './types.ts';

type Msg = Record<string, unknown>;
const obj = (v: unknown): Msg | undefined => (v && typeof v === 'object' ? (v as Msg) : undefined);

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const CJK = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af]/;

/** `substituted`: families this machine draws with other widths than the reference's. */
export function referenceTags(
  source: SlideDiagnosticSource,
  slide: Slide,
  facts: SlideFacts,
  substituted: ReadonlyMap<string, string>,
): Pro7ReferenceTag[] {
  const tags = new Set<Pro7ReferenceTag>();
  if (facts.backgroundMedia || facts.fullMedia.length || facts.partMedia.length) tags.add('mediaPlaceholder');
  if (facts.live.length) tags.add('liveText');
  for (const se of (source.baseSlide?.elements as Msg[] | undefined) ?? []) {
    const el = obj(se.element);
    if (!el || el.hidden) continue;
    for (const l of (se.dataLinks as Msg[] | undefined) ?? []) {
      if (l.PropertyType === 'alternateText') tags.add('linkedText');
      if (l.PropertyType === 'visibilityLink') tags.add('visibilityLink');
    }
    if (el.rotation) tags.add('rotated');
    if (typeof el.opacity === 'number' && el.opacity < 1) tags.add('translucent');
    const text = obj(el.text);
    const rtf = text?.rtfData as Uint8Array | undefined;
    if (!text || !rtf?.length) continue;
    const src = Buffer.from(rtf).toString('latin1');
    if (/\\csgenericrgb\\c\d+\\c\d+\\c\d+\\c\d+/.test(src)) tags.add('windowsRtf');
    if (/\\(ul|strike)(?![a-z0])/.test(src)) tags.add('underlineStrike');
    const at = obj(text.attributes);
    if (at?.capitalization === 'CAPITALIZATION_ALL_CAPS') tags.add('allCaps');
    if (at?.textGradientFill) tags.add('textGradient');
    if (at?.kerning || /\\(kerning1\\expnd|expndtw-?[1-9])/.test(src)) tags.add('letterSpacing');
    for (const c of (at?.customAttributes as Msg[] | undefined) ?? []) {
      if (c.textGradientFill) tags.add('textGradient');
      if (c.chord) tags.add('chords');
    }
    if (text.transform === 'TRANSFORM_SINGLE_LINE') tags.add('singleLineText');
    if (/ONE_(WORD|CHARACTER)_PER_LINE/.test(String(text.transform ?? ''))) tags.add('oneWordPerLine');
    if (/SCALE_FONT/.test(String(text.scaleBehavior ?? ''))) tags.add('scaleFontToFit');
  }
  for (const o of slide.objects) {
    if (o.type !== 'text' || !o.text.trim()) continue;
    if (RTL.test(o.text)) tags.add('rtlText');
    if (CJK.test(o.text)) tags.add('cjkText');
    if (o.style.lineHeight < 1) tags.add('tightLines');
    for (const s of [o.style, ...(o.runs ?? [])] as {
      fontFamily?: string;
      color?: { a: number };
      highlight?: { a: number };
    }[]) {
      // From the import, not the RTF: ProPresenter for Windows writes a clear highlight on all its text.
      if (s.highlight && s.highlight.a > 0) tags.add('highlight');
      if (s.color && s.color.a < 0.05) tags.add('hollowText');
      if (s.fontFamily && substituted.has(s.fontFamily.trim())) tags.add('fontSubstituted');
    }
  }
  return [...tags].sort();
}
