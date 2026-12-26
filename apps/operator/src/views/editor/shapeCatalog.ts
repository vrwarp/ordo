import { PRESET_GEOMS } from '@ordo/renderer/geom/presets.gen.ts';

/*
 * Track S (design-editor-tools §3.2): the shape gallery's catalogue. About 60 curated presets in seven rows
 * (Lines & arrows, Basic, Arrows, Callouts with text, Stars & banners, Symbols), every one of the 187 presets
 * in PowerPoint's nine categories (All shapes), display names, search aliases, and the legacy kind each preset
 * stores beside its geometry (`nearestLegacy`, schemas.ts: `shape` stays rect, ellipse or line). No geometry
 * data: tiles are drawn from `PRESET_GEOMS`, already in the editor's renderer chunk. Pure.
 */

/**
 * A tile's id: a preset name, or one of the line tiles that store a legacy line (no `geom`): 'line', 'arrow'
 * (an arrow head at the end) and 'doubleArrow' (both ends). 'rect' and 'ellipse' are presets that store the
 * plain legacy object (0.14.0's Rectangle and Ellipse).
 */
export type ShapeTileId = string;

export interface ShapeRow {
  readonly id: 'lines' | 'basic' | 'arrows' | 'callouts' | 'stars' | 'symbols';
  readonly label: string;
  readonly tiles: readonly ShapeTileId[];
}

/** The legacy line tiles (stored as `shape: 'line'` with arrow heads, never a `geom`). */
export const LINE_TILES = ['line', 'arrow', 'doubleArrow'] as const;

/** The curated gallery, in PowerPoint's order within each row (lines first [M §2.5]). */
export const SHAPE_ROWS: readonly ShapeRow[] = [
  {
    id: 'lines',
    label: 'Lines and arrows',
    tiles: ['line', 'arrow', 'doubleArrow', 'bentConnector3', 'curvedConnector3'],
  },
  {
    id: 'basic',
    label: 'Basic',
    tiles: [
      'rect',
      'roundRect',
      'ellipse',
      'triangle',
      'rtTriangle',
      'diamond',
      'pentagon',
      'hexagon',
      'octagon',
      'parallelogram',
      'trapezoid',
      'donut',
      'frame',
      'plaque',
      'can',
      'cube',
      'teardrop',
      'foldedCorner',
    ],
  },
  {
    id: 'arrows',
    label: 'Arrows',
    tiles: [
      'rightArrow',
      'leftArrow',
      'upArrow',
      'downArrow',
      'leftRightArrow',
      'upDownArrow',
      'chevron',
      'homePlate',
      'notchedRightArrow',
      'curvedRightArrow',
      'uturnArrow',
      'circularArrow',
      'quadArrow',
      'bentArrow',
    ],
  },
  {
    id: 'callouts',
    label: 'Callouts (with text)',
    tiles: ['wedgeRectCallout', 'wedgeRoundRectCallout', 'wedgeEllipseCallout', 'cloudCallout'],
  },
  {
    id: 'stars',
    label: 'Stars and banners',
    tiles: [
      'star5',
      'star6',
      'star8',
      'star12',
      'star24',
      'irregularSeal1',
      'irregularSeal2',
      'ribbon2',
      'ribbon',
      'wave',
      'doubleWave',
      'horizontalScroll',
    ],
  },
  {
    id: 'symbols',
    label: 'Symbols',
    tiles: ['plus', 'heart', 'cloud', 'sun', 'moon', 'lightningBolt', 'smileyFace', 'noSmoking'],
  },
];

/** Every curated tile, in gallery order. */
export const CURATED: readonly ShapeTileId[] = SHAPE_ROWS.flatMap((r) => r.tiles);

/** Presets that come with a text box in their text rectangle (callouts and word banners, §3.2). */
export const WITH_TEXT: ReadonlySet<string> = new Set([
  'wedgeRectCallout',
  'wedgeRoundRectCallout',
  'wedgeEllipseCallout',
  'cloudCallout',
  'ribbon',
  'ribbon2',
  'wave',
  'doubleWave',
]);

/** Presets inserted square (400 x 400); every other preset goes in at 600 x 400. */
const SQUARE = new Set([
  'diamond',
  'pentagon',
  'hexagon',
  'octagon',
  'donut',
  'frame',
  'cube',
  'teardrop',
  'circularArrow',
  'quadArrow',
  'star4',
  'star5',
  'star6',
  'star7',
  'star8',
  'star10',
  'star12',
  'star16',
  'star24',
  'star32',
  'irregularSeal1',
  'irregularSeal2',
  'plus',
  'heart',
  'sun',
  'moon',
  'lightningBolt',
  'smileyFace',
  'noSmoking',
  'flowChartConnector',
  'mathPlus',
  'mathMultiply',
  'gear6',
  'gear9',
  'pie',
  'chord',
  'blockArc',
  'arc',
]);

/** The connectors of the Lines row: a box, not a flat line, so the bend shows (600 x 300). */
const CONNECTOR = /^(bent|curved)Connector[2-5]$|^straightConnector1$/;

/** A preset's box when inserted: 400 x 400 square presets, 600 x 300 connectors, 600 x 400 otherwise. */
export function insertSize(preset: string): { w: number; h: number } {
  if (SQUARE.has(preset)) return { w: 400, h: 400 };
  if (CONNECTOR.test(preset)) return { w: 600, h: 300 };
  return { w: 600, h: 400 };
}

const ELLIPSE_LIKE = new Set([
  'ellipse',
  'flowChartConnector',
  'flowChartOr',
  'flowChartSummingJunction',
  'donut',
  'noSmoking',
  'smileyFace',
  'pie',
  'chord',
  'wedgeEllipseCallout',
]);
const LINE_LIKE = /^(line|lineInv|straightConnector1|(bent|curved)Connector[2-5])$/;

/**
 * The legacy kind stored beside a preset (what an older build draws): ellipse for ellipse-like presets, line
 * for the open line presets (lines and connectors), rect for everything else.
 */
export function nearestLegacy(preset: string): 'rect' | 'ellipse' | 'line' {
  if (ELLIPSE_LIKE.has(preset)) return 'ellipse';
  if (LINE_LIKE.test(preset)) return 'line';
  return 'rect';
}

/** Whether a preset is an open line (no fill; drawn by its stroke). */
export function isLinePreset(preset: string): boolean {
  return LINE_LIKE.test(preset);
}

// ---- names ---------------------------------------------------------------------------------------------

/** Names PowerPoint volunteers know, where the camel-case name would read badly. */
const NAMES: Readonly<Record<string, string>> = {
  line: 'Line',
  arrow: 'Arrow',
  doubleArrow: 'Double arrow',
  bentConnector3: 'Elbow connector',
  curvedConnector3: 'Curved connector',
  rect: 'Rectangle',
  roundRect: 'Rounded rectangle',
  ellipse: 'Oval',
  rtTriangle: 'Right triangle',
  can: 'Cylinder',
  foldedCorner: 'Folded corner',
  homePlate: 'Pentagon arrow',
  notchedRightArrow: 'Notched arrow',
  uturnArrow: 'U-turn arrow',
  wedgeRectCallout: 'Speech bubble',
  wedgeRoundRectCallout: 'Rounded speech bubble',
  wedgeEllipseCallout: 'Oval speech bubble',
  cloudCallout: 'Thought bubble',
  star5: '5-point star',
  star4: '4-point star',
  star6: '6-point star',
  star7: '7-point star',
  star8: '8-point star',
  star10: '10-point star',
  star12: '12-point star',
  star16: '16-point star',
  star24: '24-point star',
  star32: '32-point star',
  irregularSeal1: 'Explosion',
  irregularSeal2: 'Explosion 2',
  ribbon2: 'Ribbon up',
  ribbon: 'Ribbon down',
  doubleWave: 'Double wave',
  horizontalScroll: 'Scroll',
  verticalScroll: 'Vertical scroll',
  plus: 'Cross',
  lightningBolt: 'Lightning bolt',
  smileyFace: 'Smiley face',
  noSmoking: '“No” symbol',
  straightConnector1: 'Straight connector',
  mathPlus: 'Plus sign',
  mathMinus: 'Minus sign',
  mathMultiply: 'Multiplication sign',
  mathDivide: 'Division sign',
  mathEqual: 'Equal sign',
  mathNotEqual: 'Not equal sign',
  flowChartConnector: 'Flowchart: connector',
};

/** A preset's display name: the table above, else its camel-case name in words ("leftRightArrow" → "Left right arrow"). */
export function shapeLabel(id: string): string {
  const named = NAMES[id];
  if (named) return named;
  const words = id
    .slice(0, 40)
    .replace(/^flowChart/, 'Flowchart: ')
    .replace(/^actionButton/, 'Action button: ')
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2')
    .toLowerCase()
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Search words that are not in a shape's name ("cross" finds the plus, "speech" the callouts). */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  plus: ['plus', 'cross', 'church'],
  mathPlus: ['add'],
  rect: ['square', 'box'],
  roundRect: ['square', 'box', 'button'],
  ellipse: ['circle', 'ellipse', 'round'],
  flowChartConnector: ['circle'],
  wedgeRectCallout: ['speech', 'callout', 'talk', 'say'],
  wedgeRoundRectCallout: ['speech', 'callout', 'talk', 'say'],
  wedgeEllipseCallout: ['speech', 'callout', 'talk', 'say'],
  cloudCallout: ['thought', 'think', 'callout', 'cloud'],
  irregularSeal1: ['burst', 'bang', 'starburst'],
  irregularSeal2: ['burst', 'bang', 'starburst'],
  ribbon: ['banner'],
  ribbon2: ['banner'],
  wave: ['banner', 'flag'],
  doubleWave: ['banner', 'flag'],
  horizontalScroll: ['banner', 'paper'],
  heart: ['love'],
  sun: ['light'],
  lightningBolt: ['flash', 'power'],
  arrow: ['pointer'],
  homePlate: ['arrow', 'tag'],
  chevron: ['arrow'],
  triangle: ['play'],
};

// ---- all shapes ------------------------------------------------------------------------------------------

export interface ShapeCategory {
  readonly id: string;
  readonly label: string;
  readonly tiles: readonly string[];
}

/** PowerPoint's nine categories, in its order. */
const CATEGORY_LABELS = [
  ['lines', 'Lines'],
  ['rectangles', 'Rectangles'],
  ['basic', 'Basic shapes'],
  ['arrows', 'Block arrows'],
  ['equation', 'Equation shapes'],
  ['flowchart', 'Flowchart'],
  ['stars', 'Stars and banners'],
  ['callouts', 'Callouts'],
  ['action', 'Action buttons'],
] as const;

/** The PowerPoint category of a preset. */
export function categoryOf(preset: string): (typeof CATEGORY_LABELS)[number][0] {
  if (LINE_LIKE.test(preset)) return 'lines';
  if (
    /^(rect|roundRect|round1Rect|round2SameRect|round2DiagRect|snip1Rect|snip2SameRect|snip2DiagRect|snipRoundRect)$/.test(
      preset,
    )
  )
    return 'rectangles';
  if (preset.startsWith('math')) return 'equation';
  if (preset.startsWith('flowChart')) return 'flowchart';
  if (preset.startsWith('actionButton')) return 'action';
  if (/ArrowCallout$/.test(preset)) return 'arrows';
  if (/Callout|^callout[1-3]$/.test(preset)) return 'callouts';
  if (
    /^(star[0-9]+|irregularSeal[12]|ribbon2?|ellipseRibbon2?|leftRightRibbon|wave|doubleWave|verticalScroll|horizontalScroll)$/.test(
      preset,
    )
  )
    return 'stars';
  if (/Arrow|^(chevron|homePlate)$/.test(preset)) return 'arrows';
  return 'basic';
}

let allMemo: ShapeCategory[] | undefined;

/** Every preset in `PRESET_GEOMS`, once, in PowerPoint's nine categories (names sorted within each). */
export function allShapes(): readonly ShapeCategory[] {
  if (allMemo) return allMemo;
  const by = new Map<string, string[]>();
  for (const name of [...PRESET_GEOMS.keys()].sort()) {
    const c = categoryOf(name);
    const list = by.get(c) ?? [];
    list.push(name);
    by.set(c, list);
  }
  allMemo = CATEGORY_LABELS.map(([id, label]) => ({ id, label, tiles: by.get(id) ?? [] })).filter(
    (c) => c.tiles.length > 0,
  );
  return allMemo;
}

/** How many presets All shapes lists. */
export function allShapesCount(): number {
  return allShapes().reduce((n, c) => n + c.tiles.length, 0);
}

/** At most this many results; a query longer than this many characters is cut. */
const MAX_RESULTS = 60;
const MAX_QUERY = 40;

/**
 * The tiles matching `query`: every word of it starts a word of the name or an alias. Curated tiles first (in
 * gallery order), then the other presets by name. Empty query: none.
 */
export function searchShapes(query: string): ShapeTileId[] {
  const words = String(query ?? '')
    .slice(0, MAX_QUERY)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!words.length) return [];
  const hits = (id: string) => {
    const hay = [
      ...shapeLabel(id)
        .toLowerCase()
        .split(/[^a-z0-9]+/),
      ...(ALIASES[id] ?? []),
      id.toLowerCase(),
    ];
    return words.every((w) => hay.some((h) => h.startsWith(w)));
  };
  const out: string[] = [];
  for (const id of CURATED) if (hits(id) && !out.includes(id)) out.push(id);
  for (const c of allShapes()) for (const id of c.tiles) if (!out.includes(id) && hits(id)) out.push(id);
  return out.slice(0, MAX_RESULTS);
}

/** Whether `id` is a tile the gallery can insert (a curated tile or a known preset). */
export function isShapeTile(id: unknown): id is ShapeTileId {
  return (
    typeof id === 'string' &&
    id.length <= 40 &&
    ((LINE_TILES as readonly string[]).includes(id) || PRESET_GEOMS.has(id))
  );
}
