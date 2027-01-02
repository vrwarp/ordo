/**
 * The Fonts page's 'Missing fonts': what the whole library's presentations ask for and the hub lacks. An import's card
 * leaves the Import tab after ten more, and a ProPresenter song has no report in the editor, so this is where a church
 * finds the fonts of what it imported long ago. It reads every presentation: compute it only while the page is open.
 */
import { DEFAULT_FONT, type Font, type Presentation, realFonts, SCRIPT_FALLBACK_FONTS } from '@ordo/domain';
import { metricCompatible } from '@ordo/renderer/text/metricFamilies.ts';
import { fontKey } from './fontMatches.ts';
import { GENERIC_FAMILIES, missingSlideFonts, shownFamily } from './pptxImport.ts';

/**
 * Families a slide kept whole can name only to draw another font's text (`Slide.prerender.uses.fonts` also lists each
 * box's fallbacks): ordo's own font, the faces for other scripts and the free faces importers fall back to.
 */
const CHAIN_ONLY: ReadonlySet<string> = new Set(
  [
    DEFAULT_FONT,
    ...Object.values(SCRIPT_FALLBACK_FONTS).flat(),
    'Liberation Sans',
    'Liberation Sans Narrow',
    'Liberation Serif',
    'Liberation Mono',
    'Carlito',
    'Caladea',
    'Gelasio',
  ].map(fontKey),
);

/** Whether every ordo has this family, whatever a library says: it comes with the hub. */
export const comesWithOrdo = (family: string): boolean => CHAIN_ONLY.has(fontKey(family));

export type MissingFont = { family: string; presentations: number };

/**
 * The families `presentations` name and `fonts` lacks, each with how many presentations name it, the most named first.
 * Judged as the PowerPoint card judges a slide (`missingSlideFonts`), and for a slide kept whole, whose objects here
 * are a cut-down copy, by the fonts its picture uses too. A family drawn with a match is still missing.
 */
export function missingLibraryFonts(
  presentations: readonly Pick<Presentation, 'sections'>[],
  fonts: readonly Font[],
): MissingFont[] {
  const have = new Set(
    realFonts(fonts)
      .filter((f) => !f.scope)
      .map((f) => fontKey(f.family)),
  );
  const found = new Map<string, MissingFont>();
  for (const p of presentations) {
    const slides = p.sections.flatMap((s) => s.slides);
    const own = new Map<string, string>();
    for (const f of missingSlideFonts(slides, have, Number.POSITIVE_INFINITY)) own.set(fontKey(f), f);
    for (const s of slides) {
      const chain = s.prerender?.uses?.fonts ?? [];
      for (const f of chain) {
        const name = shownFamily(f);
        const k = fontKey(name);
        if (!k || own.has(k) || have.has(k) || CHAIN_ONLY.has(k) || GENERIC_FAMILIES.has(k)) continue;
        // A face of the chain with the family's own widths, on the hub: its line breaks are kept.
        if (chain.some((c) => have.has(fontKey(c)) && metricCompatible(f, c))) continue;
        own.set(k, name);
      }
    }
    for (const [k, family] of own) {
      const at = found.get(k);
      if (at) at.presentations++;
      else found.set(k, { family, presentations: 1 });
    }
  }
  return [...found.values()].sort(
    (a, b) => b.presentations - a.presentations || a.family.localeCompare(b.family),
  );
}
