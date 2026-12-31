import { useState } from 'react';
import { api, demoWithoutHub } from '@ordo/client';
import type { Playlist } from '@ordo/domain';
import { confirmDialog } from '../../components/Confirm.tsx';
import { ReadyHost } from '../../components/ReadyItem.tsx';
import { useLivePlaylistId } from '../../hooks.ts';
import { canOptInBooth, setBoothOptIn, useCapabilities, useProfile } from '../../lib/capabilities.ts';
import { removeLocal, useLibrary } from '../../state/library.ts';
import { discardPlaylistDraft } from '../../state/playlistOutbox.ts';
import { currentRole } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { goBackOr, previousAppHash } from '@ordo/client/historyLayers.ts';
import { navigate } from '../../useRoute.ts';
import { KEPT_30, saidTrashed } from '../../services/trash.ts';
import { STANDALONE_BOOTH_NOTICE } from '../settings/GeneralPage.tsx';
import { BandHome } from '../band/BandHome.tsx';
import { PastServices } from './PastServices.tsx';
import { PlaylistEditor } from './PlaylistEditor.tsx';
import { PlaylistsBrowser } from './PlaylistsBrowser.tsx';
import { useFiling } from './useFiling.tsx';
import { useMakePlaylist } from './useMakePlaylist.ts';

/**
 * Two-level Playlists workspace:
 * - Level 1 (`#/playlists`): Hybrid visual PlaylistsBrowser (Live & Upcoming aligned + Masonry Recent & Other + Folders).
 * - Level 2 (`#/playlists/:id`, or `#/playlists/:id/:itemId` with that item selected): Focused 2-pane PlaylistEditor with `← Playlists` back navigation.
 */
export function PlaylistsView({ id, itemId }: { id?: string; itemId?: string }) {
  const lib = useLibrary((s) => s.data);
  const playlists = lib.playlists;
  const folders = lib.playlistFolders;
  const { filing, dialog } = useFiling();
  const liveId = useLivePlaylistId();
  const role = currentRole();
  const caps = useCapabilities((s) => s.caps);
  const profile = useProfile(role);
  const noteGoLive = role === 'operate' && profile === 'edit';
  const optInEligible = noteGoLive && canOptInBooth(caps);
  const current = id ? playlists.find((p) => p.id === id) : undefined;
  const [past, setPast] = useState(false);
  const [ready, setReady] = useState(false);
  const [standaloneNotice, setStandaloneNotice] = useState(false);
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
      itemId={itemId}
      live={p.id === liveId}
      livePlaylistName={liveId ? playlists.find((x) => x.id === liveId)?.name : undefined}
      canOperate={role === 'operate' && profile === 'full'}
      onBack={() =>
        previousAppHash() === '#/playlists' ? goBackOr('#/playlists') : navigate({ name: 'playlists' })
      }
      onDuplicate={() => void make.duplicate(p)}
      onDelete={() => void del(p)}
      onMove={folders.length ? () => filing.ask({ playlist: p }) : undefined}
    />
  );

  const enableBooth = () => {
    if (caps.standalone) {
      setStandaloneNotice(true);
      toast(STANDALONE_BOOTH_NOTICE, 'warn', 8000);
      return;
    }
    if (setBoothOptIn(true)) {
      toast('Booth mode is on for this device. You can go live now.', 'ok');
    }
  };

  return (
    <>
      {current ? (
        noteGoLive ? (
          <div style={{ display: 'grid', gridTemplateRows: 'auto 1fr', height: '100%' }}>
            <div className="muted small go-live-note row wrap" style={{ gap: 8, alignItems: 'center' }}>
              <span data-go-live-note>Go live from the booth computer.</span>
              {optInEligible && (
                <button type="button" className="btn-sm" data-opt-in-booth onClick={enableBooth}>
                  Use this device as a booth
                </button>
              )}
              {standaloneNotice && (
                <span className="banner amber" data-standalone-booth-notice role="status">
                  {STANDALONE_BOOTH_NOTICE}
                </span>
              )}
            </div>
            <div style={{ minHeight: 0 }}>{editor(current)}</div>
          </div>
        ) : (
          editor(current)
        )
      ) : (
        <PlaylistsBrowser
          playlists={playlists}
          folders={folders}
          filing={filing}
          presentations={lib.presentations}
          media={lib.media}
          liveId={liveId}
          busy={make.busy}
          notFoundId={id}
          onOpen={(pid) => navigate({ name: 'playlists', id: pid })}
          onCreate={(name) => void make.create(name)}
          onDuplicate={(p) => void make.duplicate(p)}
          onDelete={(p) => void del(p)}
          top={demoWithoutHub() ? undefined : <BandHome playlists={playlists} />}
          onPast={demoWithoutHub() ? undefined : () => setPast(true)}
          onReady={runsHere ? () => setReady(true) : undefined}
        />
      )}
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
