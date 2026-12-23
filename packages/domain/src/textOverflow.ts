import type { TextStyle } from './schemas.ts';

/*
 * What a text box does with text that does not fit it: the one choice behind `TextStyle.autofit` and
 * `TextStyle.overflow`. Everything that shows or sets it goes through here. The labels are here too, because
 * the notes of an import send people to the control by name.
 */

export type TextOverflow = 'show' | 'shrink' | 'clip';

export const TEXT_OVERFLOW_LABEL = 'Text overflow';
export const TEXT_OVERFLOW_OPTIONS = [
  { value: 'show', label: 'Show all text' },
  { value: 'shrink', label: 'Shrink to fit' },
  { value: 'clip', label: 'Clip to box' },
] as const satisfies readonly { value: TextOverflow; label: string }[];

/** The style fields the choice sets (both are a volunteer's own on a themed lyric box). */
export const TEXT_OVERFLOW_KEYS = ['autofit', 'overflow'] as const satisfies readonly (keyof TextStyle)[];

/** The choice `s` stands for. A box that holds both fields shrinks: text that fits has nothing to clip. */
export function textOverflowOf(s: Pick<TextStyle, 'autofit' | 'overflow'>): TextOverflow {
  return s.autofit === 'shrink' ? 'shrink' : s.overflow === 'clip' ? 'clip' : 'show';
}

/** The choice's label. */
export const textOverflowLabel = (v: TextOverflow): string =>
  TEXT_OVERFLOW_OPTIONS.find((o) => o.value === v)!.label;

/**
 * `s` with the choice `v`: `s` itself when it stands for `v` already, so a stored clip beside a shrink stays
 * until something else is picked. `fitScale` is left alone.
 */
export function withTextOverflow(s: TextStyle, v: TextOverflow): TextStyle {
  if (textOverflowOf(s) === v) return s;
  const { autofit: _, overflow: __, ...rest } = s;
  return v === 'shrink'
    ? { ...rest, autofit: 'shrink' }
    : v === 'clip'
      ? { ...rest, overflow: 'clip' }
      : rest;
}
