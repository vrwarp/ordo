import { type Media, type PlanFinding, type Playlist, serviceStartsAt, zonedParts } from '@ordo/domain';
import { type MissingDeck, missingTitle } from './leftOut.ts';

/** What the phone's pages about plans say, and when (design/28 §2.3, §2.8, §5.2). The findings are planReadiness's. */

/** A plan's findings that somebody should look at; hidden slides are only told of. */
export const toCheck = (found: readonly PlanFinding[]): number =>
  found.filter((f) => f.level !== 'note').length;

export function findingWords(
  f: PlanFinding,
  from: { media: (id: string) => Media | undefined; missing?: (deck: string) => MissingDeck | undefined },
): string {
  switch (f.what) {
    case 'deck_missing':
      return missingTitle(from.missing?.(f.deck));
    case 'fonts_missing':
      return `${f.families.slice(0, 3).join(', ')}${f.families.length > 3 ? ` and ${f.families.length - 3} more` : ''} ${
        f.families.length === 1 ? 'is a font' : 'are fonts'
      } the library does not have`;
    case 'slides_hidden':
      return `${f.n} slide${f.n === 1 ? '' : 's'} hidden in this service`;
    case 'loop_empty':
      return 'Nothing is in this loop yet';
    case 'music_gone':
      return 'Its music playlist was deleted; it plays without music';
    case 'music_empty':
      return 'Its music playlist has no songs yet; it plays without music';
    case 'part_gone':
      return 'Its section is not in Settings any more, so it does nothing';
    case 'preset_gone':
      return 'Its lighting preset was deleted; the lights stay as they are';
    case 'stage_look_gone':
      return 'Its stage layout was deleted; the stage screens stay as they are';
    case 'no_service_time':
      return 'No countdown: the playlist has no service time';
    default: {
      const name = from.media(f.mediaId)?.name;
      const what = `${f.use === 'music' ? 'The music' : f.use === 'song' ? 'The song' : f.use === 'background' ? 'The background' : 'The file'}${name ? ` “${name}”` : ''}`;
      const state =
        f.what === 'media_missing'
          ? 'is not in the library any more'
          : f.what === 'media_failed'
            ? 'could not be processed'
            : 'is still being processed';
      return `${what} ${state}${f.use === 'music' ? '; the item plays without it' : f.use === 'song' ? '; the other songs play' : ''}`;
    }
  }
}

/** The day it is at the venue (YYYY-MM-DD), wherever the phone is. */
export function venueToday(timeZone: string, now = Date.now()): string {
  const p = zonedParts(now, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** What a phone changes this close to a service may have been checked already. */
export const LATE_MS = 60 * 60_000;
/** Within this long before a service only files that are ready go into its plan. */
export const NEAR_MS = 12 * 3600_000;

/** Whether the service begins within `ms` from now. */
export function beginsWithin(
  p: Pick<Playlist, 'serviceDate' | 'serviceTime'>,
  timeZone: string,
  ms: number,
  now = Date.now(),
): boolean {
  const at = serviceStartsAt(p, timeZone);
  return at !== undefined && at >= now && at - now <= ms;
}
