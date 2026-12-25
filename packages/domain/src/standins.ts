/*
 * Font matches: a free face registered under the name of a family the library lacks, so text in that family draws close
 * to the original on every screen until the real font is uploaded. Most come from Google Fonts; those it lacks come with
 * ordo (`FontMatchFace.included`), two of them the very font that was asked for. The operator reads "match"; the code says
 * stand-in (`Font.standIn`). This module is the one table of matches and the pure rules over a font list; the hub, the
 * operator, the outputs and the stage all use it. The client only ever names the missing family: the hub looks the faces
 * up here.
 *
 * Every label and face below was chosen by measurement (2026-12-23) unless its comment says otherwise: slides of real
 * ProPresenter decks drawn with the candidate and compared with ProPresenter's own exports (ink score of the slides that
 * use the family, before -> after).
 * A picture's key holds the files of a family, not their labels, so a change of a `weight` with the same face keeps the
 * key of every stored picture: raise PRERENDER_VERSION with such a change (standins.test.ts pins the table).
 */
import type { Font } from './schemas.ts';

/**
 * One face of a match: the face of `family` at `faceWeight`, registered under the missing family at `weight`. `included`:
 * its file comes with the hub (apps/hub/assets/match-fonts); absent: the hub downloads it from Google Fonts.
 */
export type FontMatchFace = {
  weight: number;
  family: string;
  faceWeight: number;
  /** The italic face; absent: the upright one. */
  style?: 'italic';
  /** The size it is drawn at, as a share of the text's, so that its lines are as wide as the missing font's; absent: 1. */
  scale?: number;
  included?: true;
};

/** The match of a missing family: `missing` as the table spells it, its faces by weight. */
export type FontMatch = { missing: string; faces: readonly FontMatchFace[] };

/**
 * The matches by missing family. Never a key: ordo's default font, a bundled family or a script fallback (their faces
 * are always there).
 */
export const FONT_MATCHES: Readonly<Record<string, readonly FontMatchFace[]>> = {
  // Regular text 88.6 -> 92.7 (162 slides). Heavy text (4 slides): Black 65.1 -> 74.6, Heavy 69.6 -> 67.4, a compromise
  // so heavy text is a drawn heavy face and not a thickened Geom.
  Avenir: [
    { weight: 400, family: 'Geom', faceWeight: 300 },
    { weight: 900, family: 'Nunito Sans', faceWeight: 800 },
  ],
  // Medium 43.1 -> 65.0 (15 slides), bold 41.9 -> 52.2 (5 slides).
  Futura: [
    { weight: 500, family: 'Jost', faceWeight: 500 },
    { weight: 700, family: 'Poppins', faceWeight: 800 },
  ],
  // Bold 62.6 -> 89.7 (26 slides); regular not measured.
  'Comic Sans MS': [
    { weight: 400, family: 'Comic Relief', faceWeight: 400 },
    { weight: 700, family: 'Comic Relief', faceWeight: 700 },
  ],
  // Bold 46.2 -> 65.5 (18 slides); regular not measured.
  'Apple SD Gothic Neo': [
    { weight: 400, family: 'Asta Sans', faceWeight: 400 },
    { weight: 700, family: 'Asta Sans', faceWeight: 700 },
  ],
  // Regular 75.1 -> 86.7 (1 slide); bold not measured. Gelasio has Georgia's widths.
  Georgia: [
    { weight: 400, family: 'Gelasio', faceWeight: 400 },
    { weight: 700, family: 'Gelasio', faceWeight: 700 },
  ],
  // Bold 65.1 -> 83.4 (4 slides, each of them better); regular not measured. Google Fonts' best gained one point (66.2).
  'Century Gothic': [
    { weight: 400, family: 'TeX Gyre Adventor', faceWeight: 400, included: true },
    { weight: 700, family: 'TeX Gyre Adventor', faceWeight: 700, included: true },
  ],
  // The font itself. No score: the reference pictures come from a Mac without it, which drew Helvetica.
  'TeX Gyre Adventor': [
    { weight: 400, family: 'TeX Gyre Adventor', faceWeight: 400, included: true },
    { weight: 700, family: 'TeX Gyre Adventor', faceWeight: 700, included: true },
  ],
  // By eye, from pictures of the font: its Latin is Segoe UI's, its bold Segoe UI Semibold's, and Selawik has Segoe UI's
  // widths. Japanese text stays with the script fallbacks. The reference pictures' Mac lacked it too.
  'Yu Gothic UI': [
    { weight: 400, family: 'Selawik', faceWeight: 400, included: true },
    { weight: 700, family: 'Selawik', faceWeight: 600, included: true },
  ],
  // The font itself, for text whose family really is Bebas Neue Book. It has no bold: its one face under 700 as well keeps
  // a browser from thickening it. Not the reference decks' font: they name BebasNeueBook in their RTF, but ask for the
  // family Bebas Neue in bold, which Google Fonts has, so it is no key here.
  'Bebas Neue Book': [
    { weight: 400, family: 'Bebas Neue Book', faceWeight: 400, included: true },
    { weight: 700, family: 'Bebas Neue Book', faceWeight: 400, included: true },
  ],
};

/** Families no Google font draws better than the bundled face already drawing them: missing family -> that face. */
export const ALREADY_CLOSEST: Readonly<Record<string, string>> = { 'Helvetica Neue': 'Liberation Sans' };

const famKey = (family: string) => family.trim().toLowerCase();

const matches = new Map<string, FontMatch>(
  Object.entries(FONT_MATCHES).map(([missing, faces]) => [famKey(missing), { missing, faces }]),
);
const closest = new Map(Object.entries(ALREADY_CLOSEST).map(([missing, face]) => [famKey(missing), face]));

/** The match of `family` (trimmed, case-insensitive), or undefined when the table has none. */
export function matchFor(family: string): FontMatch | undefined {
  return matches.get(famKey(family));
}

/** The bundled family that already draws `family` as closely as any free font, or undefined. */
export function closestFor(family: string): string | undefined {
  return closest.get(famKey(family));
}

/** The families a match draws with, once each, its regular face's first ('Geom', 'Nunito Sans'). */
export function matchNames(match: FontMatch): string[] {
  return [...new Set(match.faces.map((f) => f.family))];
}

/** Whether every file of a match comes with ordo: nothing is downloaded, and no text about it may name Google Fonts. */
export function matchIncluded(match: FontMatch): boolean {
  return match.faces.every((f) => f.included === true);
}

/** Whether `family` is drawn with itself, not with another font close to it: `names` are the families that draw it. */
export function drawnWithItself(family: string, names: readonly string[]): boolean {
  return names.length > 0 && names.every((n) => famKey(n) === famKey(family));
}

/** Whether a match is the missing font itself (`drawnWithItself`): its line breaks are the font's own. */
export function matchIsFont(match: FontMatch): boolean {
  return drawnWithItself(match.missing, matchNames(match));
}

/** What the rules below read of a library row (`Font`). */
export type StandInRow = Pick<Font, 'family' | 'scope' | 'standIn'>;

/**
 * The rows a drawer, a picker or a key may use: without the stand-in rows of every family that has a real library
 * face (not a deck's own, `scope`). The whole family goes, whatever its weights, so a line never mixes the two. A list
 * without stand-ins comes back as the same array, so nothing keyed on the list's identity changes.
 */
export function visibleFonts<T extends StandInRow>(rows: T[]): T[];
export function visibleFonts<T extends StandInRow>(rows: readonly T[]): readonly T[];
export function visibleFonts<T extends StandInRow>(rows: readonly T[]): readonly T[] {
  if (!rows.some((f) => f.standIn)) return rows;
  const real = new Set(rows.filter((f) => !f.standIn && !f.scope).map((f) => famKey(f.family)));
  return rows.filter((f) => !f.standIn || !real.has(famKey(f.family)));
}

/** The rows that are fonts of their own: every one but the stand-ins (the same array when there are none). */
export function realFonts<T extends StandInRow>(rows: T[]): T[];
export function realFonts<T extends StandInRow>(rows: readonly T[]): readonly T[];
export function realFonts<T extends StandInRow>(rows: readonly T[]): readonly T[] {
  return rows.some((f) => f.standIn) ? rows.filter((f) => !f.standIn) : rows;
}

/** The stand-in rows registered under `family`, hidden ones too: pass `visibleFonts(rows)` to ask what draws. */
export function standInsFor<T extends StandInRow>(rows: readonly T[], family: string): T[] {
  const k = famKey(family);
  return rows.filter((f) => f.standIn && famKey(f.family) === k);
}

/** The families whose faces stand in for `family` in `rows`, once each, lightest label first; [] when none does. */
export function standInNames(rows: readonly (StandInRow & Pick<Font, 'weight'>)[], family: string): string[] {
  const own = standInsFor(rows, family).sort((a, b) => a.weight - b.weight);
  return [...new Set(own.map((f) => f.standIn!.family))];
}

/** Whether `rows` hold a stand-in row for every face of the table's match of `family`; false without a match. */
export function matchComplete(rows: readonly (StandInRow & Pick<Font, 'weight'>)[], family: string): boolean {
  const match = matchFor(family);
  if (!match) return false;
  const own = standInsFor(rows, family);
  return match.faces.every((m) =>
    own.some(
      (f) =>
        f.weight === m.weight &&
        f.standIn!.weight === m.faceWeight &&
        famKey(f.standIn!.family) === famKey(m.family),
    ),
  );
}

/**
 * The identity of a row where a list keeps one face per file (the outputs' and the stage's maps, signatures and
 * acknowledgements). One file can stand in for two families, or be a library face too, so a stand-in row is known by
 * its file, family, weight and style. Every other row keeps the caller's key, `ordinary`: by default its file and family,
 * since one file can also be uploaded under two names.
 */
export function fontRowKey(
  f: Pick<Font, 'family' | 'weight' | 'style' | 'standIn'> & { file: Pick<Font['file'], 'hash'> },
  ordinary: string = `${f.file.hash}|${famKey(f.family)}`,
): string {
  return f.standIn ? `${f.file.hash}|standin|${famKey(f.family)}|${f.weight}|${f.style}` : ordinary;
}
