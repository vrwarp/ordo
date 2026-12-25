import type { CountdownCorner, CountdownPreset } from '@ordo/domain';

/** How a countdown shows on the audience screens: a look's setting, and what one playlist item can set instead. */
export const COUNTDOWN_PRESETS: readonly { value: CountdownPreset; label: string }[] = [
  { value: 'cornerCircle', label: 'Corner circle' },
  { value: 'cornerPill', label: 'Corner pill' },
  { value: 'centerHero', label: 'Large, centered' },
];

export const COUNTDOWN_CORNERS: readonly { value: CountdownCorner; label: string }[] = [
  { value: 'topLeft', label: 'Top left' },
  { value: 'topRight', label: 'Top right' },
  { value: 'bottomLeft', label: 'Bottom left' },
  { value: 'bottomRight', label: 'Bottom right' },
];

/** A time as a countdown needs it; a time field being emptied or half typed gives something else. */
export function isTimeOfDay(v: string): boolean {
  return /^\d{2}:\d{2}$/.test(v);
}
