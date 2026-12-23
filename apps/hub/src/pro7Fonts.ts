/**
 * What a ProPresenter import says about its fonts (design/20 "ProPresenter 7"): the families its text uses that
 * the library lacks, one log line per family whatever the number of slides, and the lists the import card reads.
 * Shared with the demo's service-worker hub (apps/demo/src/hub.ts), so nothing here may need Node.
 */
import { drawnWithItself, type Presentation } from '@ordo/domain';
import type { Pro7FontUse } from '@ordo/importers';
import { logSafe, RESULT_FONTS } from '@ordo/importers/pptx-report.ts';
import { metricCompatible } from '@ordo/renderer/text/fonts.ts';

/** Font names a log line shows per family. */
const NAMES_SHOWN = 3;

export type Pro7FontReport = {
  /** Families without their own or a metric-compatible face, the most used first (at most RESULT_FONTS). */
  missingFonts: string[];
  /** Missing families past those: the log names them. */
  missingFontsMore: number;
  /** Those of `missingFonts` Google Fonts has, in Google's spelling: the card offers the download. */
  googleFonts: string[];
  log: { level: 'info' | 'warn'; message: string }[];
};

/** Families every output draws as they are. */
const GENERIC: ReadonlySet<string> = new Set(['sans-serif', 'serif', 'monospace', 'system-ui']);
const key = (family: string) => logSafe(family, 100).toLowerCase();
const plural = (c: number, one: string) => `${c} ${one}${c === 1 ? '' : one.endsWith('x') ? 'es' : 's'}`;

/** The fallback lists of the boxes that use each family (the box's, for a run's family too). */
function fallbackLists(presentations: readonly Pick<Presentation, 'sections'>[]): Map<string, Set<string>> {
  const lists = new Map<string, Set<string>>();
  const add = (family: string | undefined, fallbacks: string) => {
    if (!family) return;
    const k = key(family);
    const have = lists.get(k);
    if (have) have.add(fallbacks);
    else lists.set(k, new Set([fallbacks]));
  };
  for (const p of presentations)
    for (const s of p.sections)
      for (const slide of s.slides)
        for (const o of slide.objects) {
          if (o.type !== 'text') continue;
          const fallbacks = JSON.stringify(o.style.fallbackFonts ?? []);
          add(o.style.fontFamily, fallbacks);
          for (const r of o.runs ?? []) add(r.fontFamily, fallbacks);
        }
  return lists;
}

/**
 * Compare the families an import uses with the library's. A family drawn in every box by a metric-compatible fallback
 * (Liberation Serif for Times New Roman) keeps its line breaks: an info line, not missing. What draws is the first
 * fallback the library has, as in `FontResolver.metricMatch`: a box's list serves its runs too, so a Times run in a
 * Helvetica box is drawn by Helvetica's. `google`: the families a download can be offered for. `matched`: the family
 * whose faces stand in for a missing one on this hub (a font match): it still is missing, and the log says what draws it;
 * the family itself when its own font comes with ordo.
 */
export function pro7FontReport(input: {
  fonts: readonly Pro7FontUse[];
  presentations: readonly Pick<Presentation, 'sections'>[];
  library: Iterable<string>;
  google?: Iterable<string>;
  matched?: (family: string) => string | undefined;
}): Pro7FontReport {
  const have = new Map<string, string>();
  for (const f of input.library) have.set(key(f), logSafe(f, 100));
  const google = new Map<string, string>();
  for (const f of input.google ?? []) google.set(f.toLowerCase(), f);
  const lists = fallbackLists(input.presentations);
  const out: Pro7FontReport = { missingFonts: [], missingFontsMore: 0, googleFonts: [], log: [] };
  for (const f of input.fonts) {
    const family = logSafe(f.family, 100);
    const k = family.toLowerCase();
    if (!k || have.has(k) || GENERIC.has(k)) continue;
    // What draws it, per list of fallbacks.
    const faces = [...(lists.get(k) ?? [])].map((l) =>
      (JSON.parse(l) as string[]).map((x) => have.get(key(x))).find((x) => x !== undefined),
    );
    const other = faces.filter((x) => !x || !metricCompatible(family, x));
    if (faces.length && !other.length) {
      out.log.push({ level: 'info', message: `${family}: drawn with ${faces[0]}, same line breaks` });
      continue;
    }
    const match = input.matched?.(family);
    const drawn = match ? `${logSafe(match, 100)}, its match` : (other.find((x) => x) ?? 'another font');
    const breaks = match && metricCompatible(family, match) ? 'same line breaks' : 'line breaks may differ';
    const onGoogle = google.get(k);
    if (out.missingFonts.length < RESULT_FONTS) {
      out.missingFonts.push(family);
      if (onGoogle) out.googleFonts.push(onGoogle);
    } else out.missingFontsMore++;
    if (match && drawnWithItself(family, [logSafe(match, 100)])) {
      out.log.push({ level: 'info', message: `${family}: drawn with the copy that comes with ordo` });
      continue;
    }
    const names = f.names.map((x) => logSafe(x, 100)).filter((x) => x && x.toLowerCase() !== k);
    const more = names.length - NAMES_SHOWN;
    const named = names.length
      ? ` (${names.slice(0, NAMES_SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''})`
      : '';
    out.log.push({
      level: 'warn',
      message:
        `font not available: ${family}${named}, ${plural(f.elements, 'text box')} in ` +
        `${plural(f.presentations, 'presentation')}; drawn with ${drawn}, ` +
        `${breaks}. Upload the font${onGoogle ? ' or download it from Google Fonts' : ''}.`,
    });
  }
  return out;
}
