/*
 * Track S (design-editor-tools §3.2 "Adjust"): plain names for the adjust values of the curated presets, so
 * the Object panel's Adjust group shows "Point depth" instead of "adj". Only adjust values a canvas handle
 * moves are named (an adjust without a handle, such as star5's `hf`, is never shown); a preset outside this
 * table (All shapes) shows no sliders and its canvas handles are its only control. A test checks every
 * handle of every curated preset has a name here.
 */

const ARROW = { adj1: 'Shaft thickness', adj2: 'Arrow head size' } as const;
const CALLOUT = { adj1: 'Tail position (across)', adj2: 'Tail position (down)' } as const;
const RIBBON = { adj1: 'Band thickness', adj2: 'Middle width' } as const;
const WAVE = { adj1: 'Wave height', adj2: 'Wave shift' } as const;

/** preset → adjust name → label. */
export const SHAPE_ADJ_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  bentConnector3: { adj1: 'Bend position' },
  curvedConnector3: { adj1: 'Bend position' },
  roundRect: { adj: 'Corner roundness' },
  triangle: { adj: 'Top point position' },
  hexagon: { adj: 'Side slant' },
  octagon: { adj: 'Corner cut' },
  parallelogram: { adj: 'Slant' },
  trapezoid: { adj: 'Side slant' },
  donut: { adj: 'Ring thickness' },
  frame: { adj1: 'Frame thickness' },
  plaque: { adj: 'Corner depth' },
  can: { adj: 'Top depth' },
  cube: { adj: 'Depth' },
  teardrop: { adj: 'Point length' },
  foldedCorner: { adj: 'Fold size' },
  rightArrow: ARROW,
  leftArrow: ARROW,
  upArrow: ARROW,
  downArrow: ARROW,
  leftRightArrow: ARROW,
  upDownArrow: ARROW,
  notchedRightArrow: ARROW,
  chevron: { adj: 'Point depth' },
  homePlate: { adj: 'Point depth' },
  curvedRightArrow: { adj1: 'Shaft thickness', adj2: 'Arrow head width', adj3: 'Arrow head size' },
  uturnArrow: {
    adj1: 'Shaft thickness',
    adj2: 'Arrow head width',
    adj3: 'Arrow head size',
    adj4: 'Bend roundness',
    adj5: 'Height',
  },
  circularArrow: {
    adj1: 'Shaft thickness',
    adj2: 'Arrow head width',
    adj3: 'Head angle',
    adj4: 'Start angle',
    adj5: 'Ring size',
  },
  quadArrow: { adj1: 'Shaft thickness', adj2: 'Arrow head width', adj3: 'Arrow head size' },
  bentArrow: {
    adj1: 'Shaft thickness',
    adj2: 'Arrow head width',
    adj3: 'Arrow head size',
    adj4: 'Bend roundness',
  },
  wedgeRectCallout: CALLOUT,
  wedgeRoundRectCallout: CALLOUT,
  wedgeEllipseCallout: CALLOUT,
  cloudCallout: CALLOUT,
  star5: { adj: 'Point depth' },
  star6: { adj: 'Point depth' },
  star8: { adj: 'Point depth' },
  star12: { adj: 'Point depth' },
  star24: { adj: 'Point depth' },
  ribbon: RIBBON,
  ribbon2: RIBBON,
  wave: WAVE,
  doubleWave: WAVE,
  horizontalScroll: { adj: 'Roll size' },
  plus: { adj: 'Arm thickness' },
  sun: { adj: 'Ray length' },
  moon: { adj: 'Thickness' },
  smileyFace: { adj: 'Smile' },
  noSmoking: { adj: 'Ring thickness' },
};

/** The label of a preset's adjust value, or undefined (not shown as a slider). */
export function adjLabel(preset: string | undefined, name: string): string | undefined {
  if (!preset || !Object.hasOwn(SHAPE_ADJ_LABELS, preset)) return undefined;
  const t = SHAPE_ADJ_LABELS[preset]!;
  return Object.hasOwn(t, name) ? t[name] : undefined;
}

/** A canvas handle's name: "Drag to change point depth", or "Drag to adjust" without a label. */
export function handleTitle(preset: string | undefined, names: readonly string[]): string {
  const labels = names.map((n) => adjLabel(preset, n)).filter((l): l is string => !!l);
  return labels.length
    ? `Drag to change ${labels.map((l) => l.toLowerCase()).join(' and ')}`
    : 'Drag to adjust';
}
