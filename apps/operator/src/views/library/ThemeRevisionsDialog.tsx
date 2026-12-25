import { api } from '@ordo/client';
import type { Theme } from '@ordo/domain';
import type { RevisionInfo } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { savedByText } from '../../lib/savedBy.ts';
import { upsertLocal } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';

export function ThemeRevisionsDialog({
  id,
  themeName,
  unsaved,
  onClose,
  onRestored,
}: {
  id: string;
  themeName: string;
  /** The theme has changes that are not saved: restoring a version discards them. */
  unsaved: boolean;
  onClose: () => void;
  onRestored: (theme: Theme) => void;
}) {
  const [list, setList] = useState<RevisionInfo[]>();
  const [err, setErr] = useState<string>();

  useEffect(() => {
    api<RevisionInfo[]>(`/themes/${id}/revisions`).then(setList, (e) => setErr(errorText(e)));
  }, [id]);

  const restore = async (rev: number) => {
    if (
      !(await confirmDialog(
        'Restore version',
        `Restore version ${rev} of “${themeName}”? It is saved as a new version, so no saved version is lost.${unsaved ? ' Your unsaved changes are discarded.' : ''}`,
        'Restore',
        unsaved,
      ))
    )
      return;
    try {
      const restored = await api<Theme>(`/themes/${id}/restore/${rev}`, { method: 'POST' });
      upsertLocal('themes', restored);
      toast(`Version ${rev} is back, as version ${restored.rev}.`, 'ok');
      onRestored(restored);
      onClose();
    } catch (e) {
      toast(`Could not restore: ${errorText(e)}`, 'error');
    }
  };

  return (
    <Dialog title={`Version history · ${themeName}`} onClose={onClose} width={560}>
      {err && <div className="banner red">{err}</div>}
      {!list && !err && <span className="muted">Loading…</span>}
      {list && list.length === 0 && <span className="muted">No earlier versions yet.</span>}
      {list && list.length > 0 && (
        <table className="list" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Version</th>
              <th style={{ textAlign: 'left' }}>Saved</th>
              <th style={{ textAlign: 'left' }}>By</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((r, i) => (
              <tr key={r.rev}>
                <td>
                  <b>{r.rev}</b>{' '}
                  {i === 0 && (
                    <span className="tag green" style={{ marginLeft: 6 }}>
                      Current
                    </span>
                  )}
                </td>
                <td className="small">{new Date(r.savedAt).toLocaleString()}</td>
                <td className="muted small">{savedByText(r.savedBy)}</td>
                <td style={{ textAlign: 'right' }}>
                  {i > 0 && (
                    <button type="button" className="small" onClick={() => void restore(r.rev)}>
                      Restore
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}
