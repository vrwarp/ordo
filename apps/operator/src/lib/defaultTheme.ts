import { DEFAULT_THEME, type GeneralSettings, type Theme } from '@ordo/domain';

/** The theme of new songs and of songs without their own: the one set in General, else ordo's, else the first. */
export function defaultTheme(
  themes: readonly Theme[],
  general: Pick<GeneralSettings, 'defaultThemeId'>,
): Theme {
  return (
    themes.find((t) => t.id === general.defaultThemeId) ??
    themes.find((t) => t.id === DEFAULT_THEME.id) ??
    themes[0] ??
    DEFAULT_THEME
  );
}
