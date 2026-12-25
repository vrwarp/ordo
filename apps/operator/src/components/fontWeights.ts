/** The font weights offered, named as font menus name them. */
const FONT_WEIGHTS: readonly { value: string; label: string }[] = [
  { value: '100', label: 'Thin 100' },
  { value: '200', label: 'Extra light 200' },
  { value: '300', label: 'Light 300' },
  { value: '400', label: 'Regular 400' },
  { value: '500', label: 'Medium 500' },
  { value: '600', label: 'Semi-bold 600' },
  { value: '700', label: 'Bold 700' },
  { value: '800', label: 'Extra bold 800' },
  { value: '900', label: 'Black 900' },
];

/** The options of a font weight list that shows `weight`: an imported one between the named ones is listed too. */
export function fontWeightOptions(weight: number | undefined): readonly { value: string; label: string }[] {
  if (weight === undefined) return [{ value: '', label: 'Mixed' }, ...FONT_WEIGHTS];
  const value = String(weight);
  return FONT_WEIGHTS.some((w) => w.value === value)
    ? FONT_WEIGHTS
    : [...FONT_WEIGHTS, { value, label: value }];
}

/** 'Bold 700'; a weight between the named ones as its number. */
export const fontWeightName = (weight: number): string =>
  FONT_WEIGHTS.find((w) => w.value === String(weight))?.label ?? `Weight ${weight}`;
