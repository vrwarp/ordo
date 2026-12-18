import { TEXT_WARPS, type TextWarpPreset } from '@ordo/domain';

/*
 * The bends (WordArt warps) as the editor names and groups them (design-editor-tools §3.1, track W). "Bend" is the
 * word everywhere in the UI (P8); "warp" only in code. The six common bends make the bar's popover and the panel's
 * Bend row; All bends groups the 40 as PowerPoint does: Follow path (four), then Warp (the other 36, in the
 * schema's order, which is PowerPoint's).
 */

export const BEND_NAMES: Readonly<Record<TextWarpPreset, string>> = {
  textPlain: 'Square',
  textStop: 'Stop',
  textTriangle: 'Triangle up',
  textTriangleInverted: 'Triangle down',
  textChevron: 'Chevron up',
  textChevronInverted: 'Chevron down',
  textRingInside: 'Ring inside',
  textRingOutside: 'Ring outside',
  textArchUp: 'Arch up',
  textArchDown: 'Arch down',
  textCircle: 'Circle',
  textButton: 'Button',
  textArchUpPour: 'Thick arch up',
  textArchDownPour: 'Thick arch down',
  textCirclePour: 'Thick circle',
  textButtonPour: 'Thick button',
  textCurveUp: 'Curve up',
  textCurveDown: 'Curve down',
  textCanUp: 'Can up',
  textCanDown: 'Can down',
  textWave1: 'Wave',
  textWave2: 'Wave 2',
  textDoubleWave1: 'Double wave',
  textWave4: 'Double wave 2',
  textInflate: 'Inflate',
  textDeflate: 'Deflate',
  textInflateBottom: 'Inflate bottom',
  textDeflateBottom: 'Deflate bottom',
  textInflateTop: 'Inflate top',
  textDeflateTop: 'Deflate top',
  textDeflateInflate: 'Deflate-inflate',
  textDeflateInflateDeflate: 'Deflate-inflate-deflate',
  textFadeRight: 'Fade right',
  textFadeLeft: 'Fade left',
  textFadeUp: 'Fade up',
  textFadeDown: 'Fade down',
  textSlantUp: 'Slant up',
  textSlantDown: 'Slant down',
  textCascadeUp: 'Cascade up',
  textCascadeDown: 'Cascade down',
};

/** The six common bends: the bar's popover and the panel's Bend row (after None). */
export const COMMON_BENDS: readonly TextWarpPreset[] = [
  'textArchUp',
  'textArchDown',
  'textCircle',
  'textWave1',
  'textSlantUp',
  'textButton',
];

/** All bends' Follow path group. */
export const FOLLOW_PATH: readonly TextWarpPreset[] = [
  'textArchUp',
  'textArchDown',
  'textCircle',
  'textButton',
];
/** All bends' Warp group: the other 36. */
export const WARP_GROUP: readonly TextWarpPreset[] = TEXT_WARPS.filter((p) => !FOLLOW_PATH.includes(p));

/** Bends that bend the lines round a path (text is much harder to read): the "titles only" hint. */
const HEAVY: ReadonlySet<string> = new Set([
  'textArchUp',
  'textArchDown',
  'textCircle',
  'textButton',
  'textArchUpPour',
  'textArchDownPour',
  'textCirclePour',
  'textButtonPour',
  'textRingInside',
  'textRingOutside',
]);
export const isHeavyBend = (p: string | undefined): boolean => !!p && HEAVY.has(p);

export function bendName(p: string): string {
  return Object.hasOwn(BEND_NAMES, p) ? BEND_NAMES[p as TextWarpPreset] : 'Bend';
}

/** What a bend preview draws: the text's first word (10 characters at most), else "Abc". */
export function previewWord(text: string): string {
  const w = String(text ?? '')
    .trim()
    .split(/\s+/)[0];
  return w && [...w].length <= 10 ? w : 'Abc';
}

/**
 * Why the lyric box has no bend (stage and lower thirds draw it flat): the Object panel's full sentence, and the
 * floating bar's short visible note beside its disabled Bend (review finding ux-9: a tooltip alone is not seen on
 * touch nor read before a click).
 */
export const BEND_LYRIC_REASON =
  "Bends aren't shown on stage or lower thirds, so they're off for the lyrics box.";
export const BEND_LYRIC_NOTE = 'Off for the lyrics box: not shown on stage';
