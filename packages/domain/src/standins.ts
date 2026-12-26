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
  // Regular 75.1 -> 86.7 (1 slide). Gelasio has Georgia's widths; its italic is a little narrower: 92.7 -> 93.6 (39 slides).
  Georgia: [
    { weight: 400, family: 'Gelasio', faceWeight: 400 },
    { weight: 700, family: 'Gelasio', faceWeight: 700 },
    { weight: 400, family: 'Gelasio', faceWeight: 400, style: 'italic', scale: 1.02 },
    { weight: 700, family: 'Gelasio', faceWeight: 700, style: 'italic', scale: 1.02 },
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
  // 76.1 -> 77.6 (9 slides); its bold a little narrower: 84.8 -> 85.4 (55 slides).
  Aptos: [
    { weight: 400, family: 'Geist', faceWeight: 400, scale: 0.94 },
    { weight: 700, family: 'Geist', faceWeight: 700, scale: 0.92 },
    { weight: 400, family: 'Geist', faceWeight: 400, style: 'italic', scale: 0.94 },
    { weight: 700, family: 'Geist', faceWeight: 700, style: 'italic', scale: 0.92 },
  ],
  // 76.7 -> 77.6 (9 slides).
  'Aptos Display': [
    { weight: 400, family: 'Source Sans 3', faceWeight: 400, scale: 0.96 },
    { weight: 700, family: 'Source Sans 3', faceWeight: 700, scale: 0.96 },
    { weight: 400, family: 'Source Sans 3', faceWeight: 400, style: 'italic', scale: 0.96 },
    { weight: 700, family: 'Source Sans 3', faceWeight: 700, style: 'italic', scale: 0.96 },
  ],
  // 72.6 -> 76.8 (9 slides).
  'Aptos ExtraBold': [
    { weight: 400, family: 'Hanken Grotesk', faceWeight: 800 },
    { weight: 700, family: 'Hanken Grotesk', faceWeight: 800 },
    { weight: 400, family: 'Hanken Grotesk', faceWeight: 800, style: 'italic' },
    { weight: 700, family: 'Hanken Grotesk', faceWeight: 800, style: 'italic' },
  ],
  // 76.1 -> 76.7 (6 slides).
  'Aptos Narrow': [
    { weight: 400, family: 'Roboto Condensed', faceWeight: 400 },
    { weight: 700, family: 'Roboto Condensed', faceWeight: 700 },
    { weight: 400, family: 'Roboto Condensed', faceWeight: 400, style: 'italic' },
    { weight: 700, family: 'Roboto Condensed', faceWeight: 700, style: 'italic' },
  ],
  // 88.0 -> 89.8 (65 slides), a hundredth narrower: 92.7 -> 93.1 (70 slides). Its bold is Calibri Light thickened, no heavier
  // than Carlito's regular.
  'Calibri Light': [
    { weight: 400, family: 'Carlito', faceWeight: 400, scale: 0.99 },
    { weight: 700, family: 'Carlito', faceWeight: 400, scale: 0.97 },
    { weight: 400, family: 'Carlito', faceWeight: 400, style: 'italic', scale: 0.99 },
    { weight: 700, family: 'Carlito', faceWeight: 400, style: 'italic', scale: 0.97 },
  ],
  // 78.3 -> 82.9 (9 slides).
  'Gill Sans MT': [
    { weight: 400, family: 'Quattrocento Sans', faceWeight: 400, scale: 0.94 },
    { weight: 700, family: 'Quattrocento Sans', faceWeight: 700, scale: 0.94 },
    { weight: 400, family: 'Quattrocento Sans', faceWeight: 400, style: 'italic', scale: 0.94 },
    { weight: 700, family: 'Quattrocento Sans', faceWeight: 700, style: 'italic', scale: 0.94 },
  ],
  // 81.0 -> 83.5 (9 slides); its italic a little wider: 83.7 -> 84.4 (14 slides).
  'Trebuchet MS': [
    { weight: 400, family: 'Ubuntu Sans', faceWeight: 400 },
    { weight: 700, family: 'Ubuntu Sans', faceWeight: 700 },
    { weight: 400, family: 'Ubuntu Sans', faceWeight: 400, style: 'italic', scale: 1.04 },
    { weight: 700, family: 'Ubuntu Sans', faceWeight: 700, style: 'italic', scale: 1.04 },
  ],
  // 85.2 -> 90.2 (6 slides).
  Garamond: [
    { weight: 400, family: 'Crimson Text', faceWeight: 400, scale: 0.98 },
    { weight: 700, family: 'Crimson Text', faceWeight: 700, scale: 0.98 },
    { weight: 400, family: 'Crimson Text', faceWeight: 400, style: 'italic', scale: 0.98 },
    { weight: 700, family: 'Crimson Text', faceWeight: 700, style: 'italic', scale: 0.98 },
  ],
  // 80.3 -> 89.5 (3 slides).
  Constantia: [
    { weight: 400, family: 'Vollkorn', faceWeight: 400 },
    { weight: 700, family: 'Vollkorn', faceWeight: 700 },
    { weight: 400, family: 'Vollkorn', faceWeight: 400, style: 'italic' },
    { weight: 700, family: 'Vollkorn', faceWeight: 700, style: 'italic' },
  ],
  // 80.7 -> 80.9 over Abel, a quarter too narrow (9 slides); its letters are Funnel Sans's widths within half a percent, and PowerPoint draws its
  // bold no heavier.
  'Grandview Display': [
    { weight: 400, family: 'Funnel Sans', faceWeight: 300, scale: 0.98 },
    { weight: 700, family: 'Funnel Sans', faceWeight: 300, scale: 0.98 },
    { weight: 400, family: 'Funnel Sans', faceWeight: 300, style: 'italic', scale: 0.98 },
    { weight: 700, family: 'Funnel Sans', faceWeight: 300, style: 'italic', scale: 0.98 },
  ],
  // 88.9 -> 91.5 (7 slides).
  'Amasis MT Pro Black': [
    { weight: 400, family: 'Alfa Slab One', faceWeight: 400, scale: 0.96 },
    { weight: 700, family: 'Alfa Slab One', faceWeight: 400, scale: 0.96 },
  ],
  // 69.5 -> 71.0 (9 slides), then by weight 79.4 -> 81.0.
  'Neue Haas Grotesk Text Pro': [
    { weight: 400, family: 'Libre Franklin', faceWeight: 400, scale: 1.01 },
    { weight: 700, family: 'Libre Franklin', faceWeight: 700, scale: 1.02 },
    { weight: 400, family: 'Libre Franklin', faceWeight: 400, style: 'italic', scale: 1.01 },
    { weight: 700, family: 'Libre Franklin', faceWeight: 700, style: 'italic', scale: 1.02 },
  ],
  // 91.3 -> 92.4 (7 slides).
  'Ink Free': [
    { weight: 400, family: 'Shadows Into Light Two', faceWeight: 400 },
    { weight: 700, family: 'Shadows Into Light Two', faceWeight: 400 },
  ],
  // 81.2 -> 82.0 (8 slides).
  'Avenir Next LT Pro': [
    { weight: 400, family: 'Albert Sans', faceWeight: 400, scale: 0.98 },
    { weight: 700, family: 'Albert Sans', faceWeight: 700, scale: 0.98 },
    { weight: 400, family: 'Albert Sans', faceWeight: 400, style: 'italic', scale: 0.98 },
    { weight: 700, family: 'Albert Sans', faceWeight: 700, style: 'italic', scale: 0.98 },
  ],
  // 83.4 -> 85.7 (3 slides).
  'Berlin Sans FB Demi': [
    { weight: 400, family: 'Carter One', faceWeight: 400, scale: 0.88 },
    { weight: 700, family: 'Carter One', faceWeight: 400, scale: 0.88 },
  ],
  // 92.4 -> 93.3 (6 slides).
  'Bookman Old Style': [
    { weight: 400, family: 'Gelasio', faceWeight: 400, scale: 1.02 },
    { weight: 700, family: 'Gelasio', faceWeight: 700, scale: 1.02 },
    { weight: 400, family: 'Gelasio', faceWeight: 400, style: 'italic', scale: 1.02 },
    { weight: 700, family: 'Gelasio', faceWeight: 700, style: 'italic', scale: 1.02 },
  ],
  // 95.6 -> 96.5 (5 slides).
  Century: [
    { weight: 400, family: 'Old Standard TT', faceWeight: 400, scale: 1.02 },
    { weight: 700, family: 'Old Standard TT', faceWeight: 700, scale: 1.02 },
    { weight: 400, family: 'Old Standard TT', faceWeight: 400, style: 'italic', scale: 1.02 },
  ],
  // 81.2 -> 84.0 (8 slides).
  'Sabon Next LT': [
    { weight: 400, family: 'Crimson Text', faceWeight: 400, scale: 1.06 },
    { weight: 700, family: 'Crimson Text', faceWeight: 700, scale: 1.06 },
    { weight: 400, family: 'Crimson Text', faceWeight: 400, style: 'italic', scale: 1.06 },
    { weight: 700, family: 'Crimson Text', faceWeight: 700, style: 'italic', scale: 1.06 },
  ],
  // 86.6 -> 88.3 (2 slides).
  'Book Antiqua': [
    { weight: 400, family: 'Ovo', faceWeight: 400, scale: 1.02 },
    { weight: 700, family: 'Ovo', faceWeight: 400, scale: 1.02 },
  ],
  // 82.8 -> 88.0 with its line position (14 slides). It has no bold: PowerPoint thickens it a little.
  'Lucida Sans Unicode': [
    { weight: 400, family: 'Noto Sans', faceWeight: 400, scale: 1.02 },
    { weight: 700, family: 'Noto Sans', faceWeight: 500, scale: 1.02 },
    { weight: 400, family: 'Noto Sans', faceWeight: 400, style: 'italic', scale: 1.02 },
    { weight: 700, family: 'Noto Sans', faceWeight: 500, style: 'italic', scale: 1.02 },
  ],
  // A weight of a family Google Fonts has, asked for by a name of its own. 80.2 -> 87.4 (5 slides).
  'Poppins Medium': [
    { weight: 400, family: 'Poppins', faceWeight: 500 },
    { weight: 700, family: 'Poppins', faceWeight: 700 },
    { weight: 400, family: 'Poppins', faceWeight: 500, style: 'italic' },
    { weight: 700, family: 'Poppins', faceWeight: 700, style: 'italic' },
  ],
  // As Poppins Medium; not measured.
  'Poppins Light': [
    { weight: 400, family: 'Poppins', faceWeight: 300 },
    { weight: 700, family: 'Poppins', faceWeight: 600 },
    { weight: 400, family: 'Poppins', faceWeight: 300, style: 'italic' },
    { weight: 700, family: 'Poppins', faceWeight: 600, style: 'italic' },
  ],
  // As Poppins Medium; not measured.
  'Poppins SemiBold': [
    { weight: 400, family: 'Poppins', faceWeight: 600 },
    { weight: 700, family: 'Poppins', faceWeight: 800 },
    { weight: 400, family: 'Poppins', faceWeight: 600, style: 'italic' },
    { weight: 700, family: 'Poppins', faceWeight: 800, style: 'italic' },
  ],
  // The same letters as Gill Sans MT, by the name a Mac gives them; not measured apart.
  'Gill Sans': [
    { weight: 400, family: 'Quattrocento Sans', faceWeight: 400, scale: 0.94 },
    { weight: 700, family: 'Quattrocento Sans', faceWeight: 700, scale: 0.94 },
    { weight: 400, family: 'Quattrocento Sans', faceWeight: 400, style: 'italic', scale: 0.94 },
    { weight: 700, family: 'Quattrocento Sans', faceWeight: 700, style: 'italic', scale: 0.94 },
  ],
  // 74.3 -> 76.0 (7 slides).
  'Oh Now!': [
    { weight: 400, family: 'Reenie Beanie', faceWeight: 400, scale: 0.91 },
    { weight: 700, family: 'Reenie Beanie', faceWeight: 400, scale: 0.91 },
  ],
  // 84.2 -> 85.5 (7 slides).
  'Fave Script Bold Pro': [
    { weight: 400, family: 'Cookie', faceWeight: 400, scale: 0.82 },
    { weight: 700, family: 'Cookie', faceWeight: 400, scale: 0.82 },
  ],
  // 80.4 -> 81.6 (6 slides).
  'Boucherie Block': [
    { weight: 400, family: 'Fjalla One', faceWeight: 400, scale: 0.94 },
    { weight: 700, family: 'Fjalla One', faceWeight: 400, scale: 0.94 },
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

/** A match's size (`FontMatchFace.scale`) as the field a picture's key and a drawer's face take it in; nothing for 1. */
export function scaleField(f: Pick<Font, 'standIn'>): { scale?: number } {
  return f.standIn?.scale ? { scale: f.standIn.scale } : {};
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
export function matchComplete(
  rows: readonly (StandInRow & Pick<Font, 'weight' | 'style'>)[],
  family: string,
): boolean {
  const match = matchFor(family);
  if (!match) return false;
  const own = standInsFor(rows, family);
  return match.faces.every((m) =>
    own.some(
      (f) =>
        f.weight === m.weight &&
        f.style === (m.style ?? 'normal') &&
        f.standIn!.weight === m.faceWeight &&
        f.standIn!.scale === m.scale &&
        famKey(f.standIn!.family) === famKey(m.family),
    ),
  );
}

/**
 * The identity of a row where a list keeps one face per file (the outputs' and the stage's maps, signatures and
 * acknowledgements). One file can stand in for two families, or be a library face too, so a stand-in row is known by
 * its file, family, weight, style and size. Every other row keeps the caller's key, `ordinary`: by default its file and family,
 * since one file can also be uploaded under two names.
 */
export function fontRowKey(
  f: Pick<Font, 'family' | 'weight' | 'style' | 'standIn'> & { file: Pick<Font['file'], 'hash'> },
  ordinary: string = `${f.file.hash}|${famKey(f.family)}`,
): string {
  return f.standIn
    ? `${f.file.hash}|standin|${famKey(f.family)}|${f.weight}|${f.style}${f.standIn.scale ? `|x${f.standIn.scale}` : ''}`
    : ordinary;
}
