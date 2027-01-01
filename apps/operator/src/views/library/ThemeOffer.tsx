import type { Theme } from '@ordo/domain';
import { useMemo } from 'react';
import { useLiveIds } from '../../hooks.ts';
import { useLibrary } from '../../state/library.ts';
import { dropThemeOffer, type NotUpdated, type ThemeOffer, useThemeOffers } from '../../state/themeOffers.ts';
import { nSongs, songsToUpdate, updateSongs } from './themeSongs.ts';

/** Titles named in one line; the rest are counted. */
const NAMED = 6;

function named(list: readonly NotUpdated[]): string {
  const titles = list.slice(0, NAMED).map((x) => `“${x.title}”`);
  if (list.length > NAMED) titles.push(`${list.length - NAMED} more`);
  return titles.length < 2 ? titles.join('') : `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}`;
}

/** One line for each reason, with its songs. */
export function notUpdatedLines(not: readonly NotUpdated[]): string[] {
  const groups = new Map<string, NotUpdated[]>();
  for (const x of not) {
    const key = `${x.why} ${x.detail ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  return [...groups.values()].map((g) => {
    const { why, detail } = g[0]!;
    const which = named(g);
    if (why === 'view') return `You can only view ${which}.`;
    if (why === 'unsaved') return `Save or discard your changes first: ${which}.`;
    if (why === 'editing') return `${detail || 'Someone else'} is editing ${which}.`;
    if (why === 'changed') return `Changed by someone else just now: ${which}.`;
    return `${detail || 'This song cannot take the theme.'} Not updated: ${which}.`;
  });
}

const style = { margin: '12px 18px 0', gap: 8 };

/** After a theme was saved with another look: how many songs use it, and whether they should get it. */
export function ThemeOfferBanner({ themeId }: { themeId: string }) {
  const offer = useThemeOffers((s) => s[themeId]);
  const theme = useLibrary((s) => s.data.themes.find((t) => t.id === themeId));
  if (!offer || !theme) return null;
  if (!offer.busy) return <Offer theme={theme} result={offer.result} />;
  return (
    <div className="banner blue" style={style} role="status" data-theme-offer>
      {`Updating songs: ${offer.busy.done} of ${offer.busy.total} done…`}
    </div>
  );
}

function Offer({ theme, result }: { theme: Theme; result: ThemeOffer['result'] }) {
  const presentations = useLibrary((s) => s.data.presentations);
  const live = useLiveIds();
  const songs = useMemo(() => songsToUpdate(presentations, theme), [presentations, theme]);
  const n = songs.length;
  if (!n) return null;
  return (
    <div className="banner blue col" style={style} role="status" data-theme-offer>
      <span>
        {result
          ? `${nSongs(result.updated)} updated. ${nSongs(n)} still ${n === 1 ? 'has' : 'have'} the look from before.`
          : `${nSongs(n)} ${n === 1 ? 'uses' : 'use'} this theme and still ${n === 1 ? 'has' : 'have'} the look from before.`}
      </span>
      {result ? (
        notUpdatedLines(result.not).map((l) => (
          <span key={l} className="small">
            {l}
          </span>
        ))
      ) : (
        <span className="small">
          Words, order and what was set on a slide itself stay.
          {songs.some((p) => live.has(p.id)) &&
            ' The service that is live keeps its look; it changes for next time.'}
        </span>
      )}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="primary small" onClick={() => void updateSongs(theme.id)}>
          {result ? 'Try again' : `Update ${nSongs(n)}`}
        </button>
        <button type="button" className="small" onClick={() => dropThemeOffer(theme.id)}>
          {result ? 'Close' : n === 1 ? 'Leave it' : 'Leave them'}
        </button>
      </div>
    </div>
  );
}
