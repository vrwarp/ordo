import type { Pro7LoopOffer, Pro7MusicResult } from '@ordo/protocol';
import { useState } from 'react';
import { itemTitle } from '../../lib/playlistItems.ts';
import { offeredMusic, withOfferedLoop } from '../../lib/loops.ts';
import { useLibrary } from '../../state/library.ts';
import { flushPlaylist, updatePlaylistDraft, usePlaylistOutbox } from '../../state/playlistOutbox.ts';
import { useSession } from '../../state/session.ts';
import { toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';
import { SongFiles } from './SongFiles.tsx';

/** The music playlists an import brought, and where to drop the songs that were not in it. */
export function Pro7MusicLines({ music }: { music: Pro7MusicResult | undefined }) {
  const lists = useLibrary((s) => s.data.settings.music);
  const operates = useSession((s) => s.me?.role === 'operate');
  if (!music) return null;
  const { playlists: names } = music;
  const missing = new Set(music.missing);
  // What this import did not have, and is still not here.
  const waiting = (lists ?? []).map((l) => ({
    ...l,
    songs: l.songs.filter((s) => s.file && missing.has(s.file)),
  }));
  return (
    <>
      <div className="small" data-import-music>
        {names.length
          ? `Music playlists: ${names.join(', ')} (Library → Music)`
          : 'Nothing new in the music playlists: they are all here already.'}
      </div>
      {operates && <SongFiles lists={waiting} />}
    </>
  );
}

const NAME = { before: 'Pre-service', after: 'Post-service' } as const;

/**
 * ProPresenter's music around the service as the loops ordo has for it (design/41 §6). Only offered: the import cannot
 * know that the slides turn by themselves. One that was taken, or whose slides have moved on, is not offered again.
 */
export function Pro7LoopOffers({ offers }: { offers: readonly Pro7LoopOffer[] }) {
  const lib = useLibrary((s) => s.data);
  const drafts = usePlaylistOutbox((s) => s.entries);
  const [busy, setBusy] = useState(false);
  const music = lib.settings.music ?? [];
  const open = offers.flatMap((offer) => {
    const stored = lib.playlists.find((p) => p.id === offer.playlistId);
    const playlist = stored && (drafts[stored.id]?.draft ?? stored);
    return playlist && withOfferedLoop(playlist, offer, music) ? [{ offer, playlist }] : [];
  });
  if (!open.length) return null;
  const words = {
    presentation: (id: string) => lib.presentations.find((p) => p.id === id),
    media: (id: string) => lib.media.find((m) => m.id === id),
  };
  const titles = (playlist: (typeof open)[number]['playlist'], ids: readonly string[]) =>
    ids
      .flatMap((id) => playlist.items.find((it) => it.id === id) ?? [])
      .map((it) => `“${itemTitle(it, words)}”`)
      .join(', ');
  const take = async () => {
    setBusy(true);
    const ids = new Set<string>();
    for (const { offer, playlist } of open) {
      ids.add(playlist.id);
      updatePlaylistDraft(playlist, (p) => withOfferedLoop(p, offer, music) ?? p);
    }
    const saved = await Promise.all([...ids].map((id) => flushPlaylist(id)));
    setBusy(false);
    if (saved.some((ok) => !ok)) toast('The playlist was not saved. Open it to see why.', 'error');
    else if (ids.size === 1) navigate({ name: 'playlists', id: [...ids][0]! });
  };
  const several = new Set(open.map((o) => o.playlist.id)).size > 1;
  return (
    <div className="banner small col" style={{ gap: 8, alignItems: 'stretch' }} data-import-loops>
      <span>
        In ProPresenter, music plays around this service. ordo can do it with{' '}
        {open.length === 1 ? 'a loop' : 'loops'}: the slides turn by themselves while the music plays.
      </span>
      <ul style={{ margin: 0, paddingInlineStart: 18 }}>
        {open.map(({ offer, playlist }) => {
          const list = offeredMusic(offer, music);
          return (
            <li key={`${playlist.id} ${offer.take[0]}`} data-loop-offer={offer.part}>
              <b>{NAME[offer.part]}</b>
              {several ? ` in ${playlist.name}` : ''}: {titles(playlist, offer.take)}
              {offer.countdownTo ? `, a countdown to ${offer.countdownTo}` : ''}
              {list ? `, and the music “${list.name}”` : ''}
              {offer.carries ? `. The music goes on through the next item` : ''}.
              {offer.drop.length > 0 && ` ${titles(playlist, offer.drop)} is not needed any more.`}
              {!list &&
                ` The music “${offer.music.name}” is not in ordo yet: choose it in the loop afterwards.`}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className="small primary"
        style={{ alignSelf: 'flex-start' }}
        disabled={busy}
        onClick={() => void take()}
      >
        {open.length === 1 ? `Make the ${NAME[open[0]!.offer.part]} loop` : `Make these ${open.length} loops`}
      </button>
    </div>
  );
}
