import {
  type Cue,
  expandCues,
  withMusic,
  type Media,
  type Playlist,
  type Presentation,
  shownDeck,
  withSongTitleSlide,
} from '@ordo/domain';
import { useMemo } from 'react';
import type { MissingDeck } from '../../lib/leftOut.ts';
import type { LibraryData } from '../../lib/libraryData.ts';
import { pickDefaultPlaylist } from '../../lib/playlists.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { useMissingDecks } from '../../state/playlistCheck.ts';
import { usePlaylistOutbox } from '../../state/playlistOutbox.ts';
import { useUi } from '../../state/ui.ts';

export type OperatorPlaylist = {
  playlist?: Playlist;
  live: boolean;
  cues: Cue[];
  presentation: (id: string) => Presentation | undefined;
  media: (id: string) => Media | undefined;
  /** On a hub with accounts, before the service: why Booth does not have a deck (design/34 §4.4). */
  missing?: (deck: string) => MissingDeck | undefined;
};

/** A playlist of the library with the cues it would have as a service. */
export function previewPlaylist(
  playlist: Playlist | undefined,
  lib: LibraryData,
  missing?: OperatorPlaylist['missing'],
): OperatorPlaylist {
  const presMap: Record<string, Presentation> = {};
  for (const p of lib.presentations) {
    presMap[p.id] = shownDeck(
      withSongTitleSlide(p, {
        themes: lib.themes,
        ccliLicense: lib.settings.general.ccliLicense,
      }),
    );
  }
  const mediaMap: Record<string, Media> = {};
  for (const m of lib.media) mediaMap[m.id] = m;
  const cues = playlist
    ? expandCues({
        playlist: withMusic(playlist, lib.settings.music),
        presentations: presMap,
        media: mediaMap,
        midiPresets: lib.settings.surfaces.midiPresets,
      })
    : [];
  return {
    playlist,
    live: false,
    cues,
    presentation: (id) => presMap[id],
    media: (id) => mediaMap[id],
    ...(missing ? { missing } : {}),
  };
}

/**
 * The playlist the operator view shows: the live one (from live state) while a service is live,
 * otherwise the selected library playlist (or next upcoming service) previewed with the same cue expansion
 * and reflecting any in-flight local draft from `playlistOutbox`.
 */
export function useOperatorPlaylist(): OperatorPlaylist {
  const state = useLive((s) => s.state);
  const lib = useLibrary((s) => s.data);
  const selectedId = useUi((s) => s.selectedPlaylistId);
  const outbox = usePlaylistOutbox((s) => s.entries);
  const running = state.mode === 'live' && !!state.resolved;
  const missing = useMissingDecks(running ? undefined : pickDefaultPlaylist(lib.playlists, selectedId)?.id);
  return useMemo(() => {
    if (state.mode === 'live' && state.resolved) {
      const r = state.resolved;
      const libMedia = new Map(lib.media.map((m) => [m.id, m]));
      return {
        playlist: r.playlist,
        live: true,
        cues: state.cues,
        presentation: (id) => r.presentations[id],
        media: (id) => r.media[id] ?? libMedia.get(id),
      };
    }
    const base = pickDefaultPlaylist(lib.playlists, selectedId);
    const playlist = base ? (outbox[base.id]?.draft ?? base) : undefined;
    return previewPlaylist(playlist, lib, missing);
  }, [state.mode, state.resolved, state.cues, lib, selectedId, outbox, missing]);
}
