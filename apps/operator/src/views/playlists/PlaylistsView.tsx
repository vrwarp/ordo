import { useState } from 'react';
import { api, demoWithoutHub } from '@ordo/client';
import type { Playlist } from '@ordo/domain';
import { confirmDialog } from '../../components/Confirm.tsx';
import { PlaylistPicker } from '../../components/PlaylistPicker.tsx';
import { ReadyHost } from '../../components/ReadyItem.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { useLivePlaylistId } from '../../hooks.ts';
import { useProfile } from '../../lib/capabilities.ts';
import { sortPlaylistsUpcoming } from '../../lib/playlists.ts';
import { removeLocal, useLibrary } from '../../state/library.ts';
import { discardPlaylistDraft } from '../../state/playlistOutbox.ts';
import { currentRole } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';
import { KEPT_30, saidTrashed } from '../../services/trash.ts';
import { PastServices } from './PastServices.tsx';
import { PlaylistEditor } from './PlaylistEditor.tsx';
import { useFiling } from './useFiling.tsx';
import { useMakePlaylist } from './useMakePlaylist.ts';

const SIDEBAR_KEY = 'ordo.playlists.showSidebar';

export function PlaylistsView({ id }: { id?: string }) {
  const playlists = useLibrary((s) => s.data.playlists);
  const folders = useLibrary((s) => s.data.playlistFolders);
  const { filing, dialog } = useFiling();
  const liveId = useLivePlaylistId();
  const role = currentRole();
  const profile = useProfile(role);
  const noteGoLive = role === 'operate' && profile === 'edit';
  const sorted = sortPlaylistsUpcoming(playlists);
  const current = playlists.find((p) => p.id === id) ?? (id ? undefined : sorted[0]);
  const [showSidebar, setShowSidebar] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== '0';
    } catch {
      return true;
    }
  });

  const toggleSidebar = () => {
    setShowSidebar((v) => {
      const next = !v;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const [past, setPast] = useState(false);
  const [ready, setReady] = useState(false);
  const runsHere = role === 'operate' && profile === 'full' && !demoWithoutHub();
  const make = useMakePlaylist((p) => navigate({ name: 'playlists', id: p.id }));

  const del = async (p: Playlist) => {
    if (
      !(await confirmDialog(
        'Delete playlist',
        `Delete “${p.name}”?${demoWithoutHub() ? '' : ` ${KEPT_30}`}`,
        'Delete',
        true,
      ))
    )
      return;
    try {
      await api(`/playlists/${p.id}`, { method: 'DELETE' });
      discardPlaylistDraft(p.id);
      removeLocal('playlists', p.id);
      void saidTrashed(p.id, p.name);
      if (p.id === current?.id) navigate({ name: 'playlists' });
    } catch (e) {
      toast(`Could not delete the playlist: ${errorText(e)}`, 'error');
    }
  };

  const editor = (p: Playlist) => (
    <PlaylistEditor
      key={p.id}
      playlist={p}
      live={p.id === liveId}
      canOperate={role === 'operate' && profile === 'full'}
      showPlaylistsSidebar={showSidebar}
      onTogglePlaylistsSidebar={toggleSidebar}
      onDuplicate={() => void make.duplicate(p)}
      onDelete={() => void del(p)}
      onMove={folders.length ? () => filing.ask({ playlist: p }) : undefined}
    />
  );

  return (
    <>
      <SplitPane
        storageKey="playlists-outer"
        panels={[
          // With no playlist open the list is always there: it is the only way to one.
          ...(showSidebar || !current
            ? [
                {
                  id: 'playlists-list',
                  size: 210,
                  min: 170,
                  max: 320,
                  content: (
                    <PlaylistPicker
                      variant="sidebar"
                      playlists={playlists}
                      folders={folders}
                      filing={filing}
                      selectedId={current?.id}
                      liveId={liveId}
                      onSelect={(pid) => navigate({ name: 'playlists', id: pid })}
                      busy={make.busy}
                      onCreate={(name) => void make.create(name)}
                      onDuplicate={(p) => void make.duplicate(p)}
                      onDelete={(p) => void del(p)}
                      onPast={demoWithoutHub() ? undefined : () => setPast(true)}
                      onReady={runsHere ? () => setReady(true) : undefined}
                    />
                  ),
                },
              ]
            : []),
          {
            id: 'playlist-workspace',
            content: current ? (
              noteGoLive ? (
                <div style={{ display: 'grid', gridTemplateRows: 'auto 1fr', height: '100%' }}>
                  <div className="muted small go-live-note" data-go-live-note>
                    Go live from the booth computer.
                  </div>
                  <div style={{ minHeight: 0 }}>{editor(current)}</div>
                </div>
              ) : (
                editor(current)
              )
            ) : (
              <div className="center muted">
                {id
                  ? 'This playlist no longer exists. Choose one on the left.'
                  : 'Create a playlist on the left to start building a service.'}
              </div>
            ),
          },
        ]}
      />
      {ready && <ReadyHost onClose={() => setReady(false)} />}
      {dialog}
      {past && (
        <PastServices
          onClose={() => setPast(false)}
          onMade={(p) => navigate({ name: 'playlists', id: p.id })}
        />
      )}
    </>
  );
}
