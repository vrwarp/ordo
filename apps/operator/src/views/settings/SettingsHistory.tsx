import { api } from '@ordo/client';
import type { RevisionInfo, Settings, SettingsKey } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { savedByText } from '../../lib/savedBy.ts';
import { takeSettings } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** What one history covers, and what it does not bring back (the hub's settingshistory.ts). */
const ABOUT: Partial<Record<SettingsKey, { name: string; not?: string; onAir?: true }>> = {
  looks: { name: 'Looks', onAir: true },
  outputs: {
    name: 'Screens',
    not: 'The links of the screens and the displays they open on stay as they are.',
    onAir: true,
  },
  audio: { name: 'Audio', not: 'The volume and the chosen speakers stay as they are.', onAir: true },
  keymap: { name: 'Keyboard' },
  surfaces: {
    name: 'Stream Deck, MIDI and stage messages',
    not: 'These three are kept together. The MIDI switch and the default MIDI output stay as they are.',
  },
  general: { name: 'General', onAir: true },
};

/** "History…" in a settings page's bar, and the versions it opens. */
export function SettingsHistory({ of }: { of: SettingsKey }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="small ghost" onClick={() => setOpen(true)}>
        History…
      </button>
      {open && <HistoryDialog of={of} onClose={() => setOpen(false)} />}
    </>
  );
}

function HistoryDialog({ of, onClose }: { of: SettingsKey; onClose: () => void }) {
  const about = ABOUT[of] ?? { name: 'Settings' };
  const [list, setList] = useState<RevisionInfo[]>();
  const [err, setErr] = useState<string>();
  useEffect(() => {
    api<RevisionInfo[]>(`/settings/${of}/revisions`).then(setList, (e) => setErr(errorText(e)));
  }, [of]);

  const restore = async (r: RevisionInfo) => {
    const live = about.onAir && useLive.getState().state.mode === 'live';
    const when = new Date(r.savedAt).toLocaleString();
    if (
      !(await confirmDialog(
        'Restore version',
        `${about.name} as saved on ${when}? It is saved as a new version, so no saved version is lost.${
          live ? '\n\nA service is live: its screens change at once.' : ''
        }`,
        'Restore',
        live,
      ))
    )
      return;
    try {
      takeSettings(
        of,
        await api<Settings[SettingsKey]>(`/settings/${of}/restore/${r.rev}`, { method: 'POST' }),
      );
      toast('Restored', 'ok');
      onClose();
    } catch (e) {
      toast(`Could not restore: ${errorText(e)}`, 'error');
    }
  };

  return (
    <Dialog title={`Version history · ${about.name}`} onClose={onClose} width={620}>
      {err && <div className="banner red">{err}</div>}
      {!list && !err && <span className="muted">Loading…</span>}
      {list?.length === 0 && <span className="muted">Nothing was changed yet.</span>}
      {!!list?.length && (
        <table className="list" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Saved</th>
              <th style={{ textAlign: 'left' }}>By</th>
              <th style={{ textAlign: 'left' }}>Changed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((r, i) => (
              <tr key={r.rev}>
                <td className="small">{new Date(r.savedAt).toLocaleString()}</td>
                <td className="muted small">{savedByText(r.savedBy)}</td>
                <td className="small">{r.title || (i === list.length - 1 ? 'First version' : '')}</td>
                <td style={{ textAlign: 'right' }}>
                  {i === 0 ? (
                    <span className="tag green">Current</span>
                  ) : (
                    <button type="button" className="small" onClick={() => void restore(r)}>
                      Restore
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {about.not && <p className="muted small">{about.not}</p>}
    </Dialog>
  );
}
