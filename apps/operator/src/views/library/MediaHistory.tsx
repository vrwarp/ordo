import { api } from '@ordo/client';
import type { Media } from '@ordo/domain';
import type { MediaSettings, RevisionInfo } from '@ordo/protocol';
import { useState } from 'react';
import { HistoryTable } from '../../components/HistoryTable.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { upsertLocal } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** "History…" of a media item: what was set on it before (design/39 step 3). Its files are not in it. */
export function MediaHistory({ media }: { media: Media }) {
  const [open, setOpen] = useState(false);
  const restore = async (r: RevisionInfo) => {
    try {
      const { trim, ...was } = await api<MediaSettings>(`/media/${media.id}/revisions/${r.rev}`);
      let now = await api<Media>(`/media/${media.id}`, {
        method: 'PUT',
        json: { ...was, midi: was.midi ?? null },
      });
      if (JSON.stringify(trim) !== JSON.stringify(now.trim))
        now = await api<Media>(`/media/${media.id}/trim`, { method: 'PUT', json: { trim: trim ?? null } });
      upsertLocal('media', now);
      toast('Restored', 'ok');
      setOpen(false);
    } catch (e) {
      toast(`Could not restore: ${errorText(e)}`, 'error');
    }
  };
  return (
    <>
      <button type="button" className="small ghost" onClick={() => setOpen(true)}>
        History…
      </button>
      {open && (
        <Dialog title={`Version history · ${media.name}`} onClose={() => setOpen(false)} width={620}>
          <HistoryTable
            from={`/media/${encodeURIComponent(media.id)}/revisions`}
            onRestore={(r) => void restore(r)}
          />
        </Dialog>
      )}
    </>
  );
}
