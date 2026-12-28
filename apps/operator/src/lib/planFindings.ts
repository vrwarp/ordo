import {
  DEFAULT_FONT,
  type Font,
  type Media,
  type MusicPlaylist,
  type PlanFinding,
  type Playlist,
  planReadiness,
  type Presentation,
  standInNames,
} from '@ordo/domain';
import { fontKey } from './fontMatches.ts';
import { missingLibraryFonts } from './missingFonts.ts';

/**
 * What is not right in a plan, for its page on a phone and its row in the list, so that the two never differ. Fonts are
 * judged as on the Fonts page: a family drawn with a match is settled. ordo's own font comes with the app.
 */
export function planFindings(
  plan: Pick<Playlist, 'items'>,
  from: {
    presentation: (id: string) => Presentation | undefined;
    media: (id: string) => Media | undefined;
    fonts: readonly Font[];
    music?: readonly MusicPlaylist[];
  },
): PlanFinding[] {
  const own = fontKey(DEFAULT_FONT);
  return planReadiness(plan, {
    presentation: from.presentation,
    media: from.media,
    music: from.music,
    missingFonts: (p) =>
      missingLibraryFonts([p], from.fonts)
        .map((f) => f.family)
        .filter((f) => fontKey(f) !== own && !standInNames(from.fonts, f).length),
  });
}
