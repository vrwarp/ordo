import { api } from '@ordo/client';
import { newId, type Playlist } from '@ordo/domain';
import { useState } from 'react';
import { duplicatePlaylistPayload, newPlaylistName, nextSundayIso } from '../../lib/playlists.ts';
import { upsertLocal } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** Make a playlist, new or a copy, on the hub; `made` gets it. One at a time: a double click makes one. */
export function useMakePlaylist(made: (p: Playlist) => void) {
  const [busy, setBusy] = useState(false);

  const post = async (json: object, doing: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await api<Playlist>('/playlists', { method: 'POST', json });
      upsertLocal('playlists', p);
      made(p);
    } catch (e) {
      toast(`Could not ${doing} playlist: ${errorText(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return {
    busy,
    create: (name = '') => {
      const serviceDate = nextSundayIso();
      const json = {
        id: newId(),
        rev: 1,
        name: name.trim() || newPlaylistName(serviceDate),
        items: [],
        serviceDate,
      };
      return post(json, 'create the');
    },
    duplicate: (p: Playlist) => post(duplicatePlaylistPayload(p), 'duplicate the'),
  };
}
