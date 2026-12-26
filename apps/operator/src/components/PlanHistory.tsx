import { api } from '@ordo/client';
import type { Playlist } from '@ordo/domain';
import type { PlaylistRestoreRes, RevisionInfo } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { useMediaLookup, usePresentationLookup } from '../hooks.ts';
import { formatDayTime } from '../i18n/index.ts';
import { itemTitle } from '../lib/playlistItems.ts';
import { savedByText } from '../lib/savedBy.ts';
import { upsertLocal } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';
import { confirmDialog } from './Confirm.tsx';
import { Dialog } from './Dialog.tsx';
import './planHistory.css';

/** The versions shown at first, and more of them at a press. */
const PAGE = 20;

/**
 * The versions of a playlist (design/28 §17.2 step 4), the same on a phone and a computer: who saved them and when, what
 * was in each, and putting one back. That makes it the newest version, and what was there before stays in the list.
 */
export default function PlanHistory(props: {
  playlist: Playlist;
  /** Why none can be put back now. */
  blocked?: string;
  onClose: () => void;
}) {
  const { id, rev: now } = props.playlist;
  const [list, setList] = useState<readonly RevisionInfo[]>();
  const [err, setErr] = useState<string>();
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number>();
  const [version, setVersion] = useState<Playlist>();
  const [busy, setBusy] = useState(false);
  const url = `/playlists/${encodeURIComponent(id)}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a version that is saved meanwhile is the newest one
  useEffect(() => {
    api<RevisionInfo[]>(`${url}/revisions`).then(setList, (e) => setErr(errorText(e)));
  }, [url, now]);
  useEffect(() => {
    setVersion(undefined);
    if (open === undefined) return;
    let left = false;
    api<Playlist>(`${url}/revisions/${open}`).then(
      (p) => !left && setVersion(p),
      (e) => {
        if (left) return;
        setOpen(undefined);
        toast(`That version could not be opened: ${errorText(e)}`, 'error');
      },
    );
    return () => {
      left = true;
    };
  }, [url, open]);
  const restore = async (rev: number) => {
    const words =
      'The playlist becomes what it was in this version. What it is now stays in the version history.';
    if (!(await confirmDialog('Restore version', words, 'Restore'))) return;
    setBusy(true);
    try {
      const r = await api<PlaylistRestoreRes>(`${url}/restore/${rev}`, { method: 'POST' });
      upsertLocal('playlists', r.playlist);
      toast(
        r.leftOut
          ? `Restored, without ${r.leftOut === 1 ? '1 item that is' : `${r.leftOut} items that are`} no longer in the library.`
          : 'Restored.',
        r.leftOut ? 'warn' : 'ok',
        r.leftOut ? 8000 : undefined,
      );
      props.onClose();
    } catch (e) {
      toast(`Could not restore: ${errorText(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Version history" onClose={props.onClose}>
      <div className="plan-history" data-plan-history>
        {props.blocked && (
          <p className="muted" role="status">
            {props.blocked}
          </p>
        )}
        {err && <p className="banner red">{err}</p>}
        {!list && !err && <p className="muted">Loading…</p>}
        {list?.length === 0 && <p className="muted">No versions yet: the next change makes one.</p>}
        <ol>
          {list?.slice(0, shown).map((r, i) => (
            <li key={r.rev}>
              <button
                type="button"
                aria-expanded={open === r.rev}
                onClick={() => setOpen(open === r.rev ? undefined : r.rev)}
              >
                <b>{i === 0 ? 'Now' : when(r.savedAt)}</b>
                <span className="muted">
                  {[i === 0 && when(r.savedAt), savedByText(r.savedBy)].filter(Boolean).join(' · ')}
                </span>
              </button>
              {open === r.rev && (
                <div data-version={r.rev}>
                  {version ? <Version p={version} /> : <p className="muted">Loading…</p>}
                  {i > 0 && version && (
                    <button
                      type="button"
                      className="primary"
                      disabled={!!props.blocked || busy}
                      onClick={() => void restore(r.rev)}
                    >
                      {busy ? 'Restoring…' : 'Restore this version'}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
        {list && list.length > shown && (
          <button type="button" onClick={() => setShown((n) => n + PAGE)}>
            Older versions ({list.length - shown})
          </button>
        )}
      </div>
    </Dialog>
  );
}

const when = (at: string) => {
  const t = Date.parse(at);
  const recent = Date.now() - t < 6 * 86_400_000;
  return recent ? formatDayTime(t) : new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' });
};

/** A version's name and items; what is gone since says so. */
function Version({ p }: { p: Playlist }) {
  const presentation = usePresentationLookup();
  const media = useMediaLookup();
  return (
    <>
      <p dir="auto">
        <b>{p.name}</b>
      </p>
      {p.items.length ? (
        <ul>
          {p.items.map((it) => (
            <li key={it.id} dir="auto">
              {itemTitle(it, { presentation, media })}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Without items.</p>
      )}
    </>
  );
}
