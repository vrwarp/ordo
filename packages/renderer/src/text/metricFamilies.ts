import type { Font } from '@ordo/domain';

/*
 * Which families share their advance widths, and what a stand-in row (`Font.standIn`) tells a drawer. Apart from
 * fonts.ts so that a page that only passes faces on (fontLoads, the stage) does not carry the resolver.
 */

/**
 * Families whose faces have the same advance widths: one draws another's text without moving a line break
 * (fontconfig's 30-metric-aliases.conf, the bundled substitutes of design/27 §10). Calibri Light is not
 * Calibri's: Carlito stands in for it only as the nearest face.
 */
export const METRIC_FAMILIES: readonly (readonly string[])[] = [
  [
    'Arial',
    'Helvetica',
    'Liberation Sans',
    'Arimo',
    'Albany',
    'Albany AMT',
    'Nimbus Sans',
    'Nimbus Sans L',
    'TeX Gyre Heros',
  ],
  ['Arial Narrow', 'Helvetica Narrow', 'Liberation Sans Narrow', 'Nimbus Sans Narrow', 'TeX Gyre Heros Cn'],
  [
    'Times New Roman',
    'Times',
    'Liberation Serif',
    'Tinos',
    'Thorndale',
    'Thorndale AMT',
    'Nimbus Roman',
    'Nimbus Roman No9 L',
    'TeX Gyre Termes',
  ],
  [
    'Courier New',
    'Courier',
    'Liberation Mono',
    'Cousine',
    'Cumberland',
    'Cumberland AMT',
    'Nimbus Mono PS',
    'Nimbus Mono L',
    'TeX Gyre Cursor',
  ],
  ['Calibri', 'Carlito'],
  ['Cambria', 'Caladea'],
  ['Georgia', 'Gelasio'],
];

const metricGroup = new Map<string, number>();
METRIC_FAMILIES.forEach((g, i) => {
  for (const f of g) metricGroup.set(f.toLowerCase(), i);
});

/** Whether a face of family `face` draws text of family `family` with the same widths (case-insensitive). */
export function metricCompatible(family: string, face: string): boolean {
  const a = family.trim().toLowerCase();
  const b = face.trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const g = metricGroup.get(a);
  return g !== undefined && g === metricGroup.get(b);
}

/**
 * The size a bundled substitute is drawn at, as a share of the text's, for its lines to be as wide as the family's own:
 * regular, bold, italic, bold italic. Caladea is always named with Cambria's widths, yet the Cambria that Office ships
 * (read from two decks of the public corpus that embed it) sets running text 1 to 5% wider, digits 8 to 10%. PowerPoint
 * for the web's lines are 4% wider than Caladea's too.
 */
const WIDTH_SIZE: Readonly<Record<string, readonly [number, number, number, number]>> = {
  'cambria|caladea': [1.05, 1.025, 1.035, 1.015],
};

/** The share of the text's size `face` draws `family` at in an imported text (`FaceRequest.asWide`); 1 but for a few. */
export function widthSize(family: string, face: string, weight: number, italic: boolean): number {
  const k = `${family.trim()}|${face.trim()}`.toLowerCase();
  return Object.hasOwn(WIDTH_SIZE, k) ? WIDTH_SIZE[k]![(weight >= 600 ? 1 : 0) + (italic ? 2 : 0)]! : 1;
}

/**
 * A box's stand-in fonts (`TextStyle.fallbackFonts`, one list for every font of the box) in the order text of `family`
 * tries them: those standing in for `family` first, so Arial words in a Calibri box are not drawn in Carlito.
 */
export function fallbacksFor(family: string, fallbacks: readonly string[]): readonly string[] {
  // Carlito is the nearest face to Calibri Light, though not of its widths.
  const of = family.trim().toLowerCase() === 'calibri light' ? 'Calibri' : family;
  const own = fallbacks.filter((f) => metricCompatible(of, f));
  return own.length ? [...own, ...fallbacks.filter((f) => !own.includes(f))] : fallbacks;
}

/** The fields of a stand-in's face a drawer needs (`FontFile`, `FontLoad` and the workers' own font messages). */
export type StandInFields = { standIn?: true; substitute?: true; scale?: number };

/**
 * What a library row adds to the face a drawer registers for it: nothing for a font of its own; for a stand-in
 * (`Font.standIn`) `standIn`, and `substitute` unless its face has the missing family's widths (Gelasio for Georgia), and the `scale` it is drawn at.
 * Every mapper of a `Font` to a drawer's face spreads it, over `visibleFonts(...)` of the whole list.
 */
export function standInFields(f: Pick<Font, 'family' | 'standIn'>): StandInFields {
  if (!f.standIn) return {};
  return {
    standIn: true,
    ...(metricCompatible(f.family, f.standIn.family) ? {} : { substitute: true }),
    ...(f.standIn.scale ? { scale: f.standIn.scale } : {}),
  };
}

/** The FontFace descriptor of a face drawn at `scale` times the text's size; nothing for 1. */
export function sizeAdjust(scale: number | undefined): { sizeAdjust?: string } {
  return scale ? { sizeAdjust: `${Math.round(scale * 1000) / 10}%` } : {};
}
