import { api } from '@ordo/client';
import { newId, type Playlist } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { type ReactNode, useState } from 'react';
import { confirmDialog, promptDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { folderChoices } from '../../lib/playlistFolders.ts';
import { removeLocal, upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** What is moved: a playlist, or a folder with all that is in it. */
type Moving = { playlist: Playlist } | { folder: Folder };

export type Filing = {
  create: (parentId?: string) => void;
  rename: (f: Folder) => void;
  remove: (f: Folder) => void;
  /** Into a folder (undefined: the top) at once, or where the dialog says. */
  move: (what: Moving, to: string | undefined) => void;
  ask: (what: Moving) => void;
};

/** What Booth does with the folders of playlists (design/40 §7), and the dialog that asks where something goes. */
export function useFiling(): { filing: Filing; dialog: ReactNode } {
  const [moving, setMoving] = useState<Moving>();
  const tried = async (doing: () => Promise<unknown>) => {
    try {
      await doing();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const put = async (f: Folder) =>
    upsertLocal(
      'playlistFolders',
      await api<Folder>(`/playlist-folders/${encodeURIComponent(f.id)}`, { method: 'PUT', json: f }),
    );
  const filing: Filing = {
    create: (parentId) =>
      void tried(async () => {
        const name = await promptDialog({ title: 'New folder', label: 'Name', initial: '', ok: 'Create' });
        if (!name) return;
        const json = { id: newId(), name, ...(parentId ? { parentId } : {}) };
        upsertLocal('playlistFolders', await api<Folder>('/playlist-folders', { method: 'POST', json }));
      }),
    rename: (f) =>
      void tried(async () => {
        const name = await promptDialog({
          title: 'Rename folder',
          label: 'Name',
          initial: f.name,
          ok: 'Rename',
        });
        if (name && name !== f.name) await put({ ...f, name });
      }),
    remove: (f) =>
      void tried(async () => {
        const text = `Delete the folder “${f.name}”? The playlists and folders in it stay, and move up one level.`;
        if (!(await confirmDialog('Delete folder', text, 'Delete', true))) return;
        await api(`/playlist-folders/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
        // What moved up is told by the hub.
        removeLocal('playlistFolders', f.id);
      }),
    move: (what, to) =>
      void tried(async () => {
        if ('folder' in what) {
          const { parentId, ...f } = what.folder;
          if (parentId !== to) await put({ ...f, ...(to ? { parentId: to } : {}) });
        } else if (what.playlist.folderId !== to)
          upsertLocal(
            'playlists',
            await api<Playlist>(`/playlists/${encodeURIComponent(what.playlist.id)}/folder`, {
              method: 'PUT',
              json: { folderId: to ?? null },
            }),
          );
      }),
    ask: setMoving,
  };
  return {
    filing,
    dialog: moving && (
      <MoveDialog
        what={moving}
        onClose={() => setMoving(undefined)}
        onMove={(to) => {
          setMoving(undefined);
          filing.move(moving, to);
        }}
      />
    ),
  };
}

function MoveDialog({
  what,
  onClose,
  onMove,
}: {
  what: Moving;
  onClose: () => void;
  onMove: (to: string | undefined) => void;
}) {
  const folders = useLibrary((s) => s.data.playlistFolders);
  const [name, at, self] =
    'folder' in what
      ? [what.folder.name, what.folder.parentId, what.folder.id]
      : [what.playlist.name, what.playlist.folderId];
  const [to, setTo] = useState(at ?? '');
  return (
    <Dialog
      title={`Move “${name}”`}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={() => onMove(to || undefined)}>
            Move
          </button>
        </>
      }
    >
      <label className="col" style={{ gap: 4 }}>
        <span className="small">Folder</span>
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">No folder</option>
          {folderChoices(folders, self).map((f) => (
            <option key={f.id} value={f.id}>
              {f.path}
            </option>
          ))}
        </select>
      </label>
    </Dialog>
  );
}
