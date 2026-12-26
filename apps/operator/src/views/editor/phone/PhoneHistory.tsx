import { api } from '@ordo/client';
import { draftChanges, type Presentation } from '@ordo/domain';
import type { RevisionInfo } from '@ordo/protocol';
import { useEffect, useMemo, useState } from 'react';
import { confirmDialog } from '../../../components/Confirm.tsx';
import { Dialog } from '../../../components/Dialog.tsx';
import { formatDayTime } from '../../../i18n/index.ts';
import { useHasOwners } from '../../../lib/access.ts';
import { savedByText } from '../../../lib/savedBy.ts';
import { useLocks } from '../../../state/slideLocks.ts';
import { errorText, toast } from '../../../state/toasts.ts';
import { replaceBase, useEditor } from '../editorStore.ts';
import { RevisionSlideThumb, restoreWords, savedByWords } from '../RevisionsDialog.tsx';

/** The versions shown at first, and more of them at a tap: a deck may have two hundred. */
const PAGE = 20;
/** The slides of a version that are drawn. */
const SHOWN = 6;

/**
 * The versions of a deck or song on a phone (design/28 §2.11): who saved them and when, from the hub's list, which holds no
 * slides. A version is fetched when it is opened, and the one before it goes then. Restoring makes it the newest version at
 * once, and so it waits until nothing of this phone's own does.
 */
export default function PhoneHistory({
  id,
  readOnly,
  onClose,
}: {
  id: string;
  /** In the live service, or closed to this person. */
  readOnly: boolean;
  onClose: () => void;
}) {
  const owners = useHasOwners();
  const dirty = useEditor((s) => s.id === id && s.dirty);
  const base = useEditor((s) => (s.id === id ? s.base : undefined));
  const what = base?.kind === 'song' ? 'song' : 'deck';
  const [list, setList] = useState<readonly RevisionInfo[]>();
  const [err, setErr] = useState<string>();
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number>();
  const [version, setVersion] = useState<Presentation>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<RevisionInfo[]>(`/presentations/${id}/revisions`).then(setList, (e) => setErr(errorText(e)));
  }, [id]);
  useEffect(() => {
    setVersion(undefined);
    if (open === undefined) return;
    let left = false;
    api<Presentation>(`/presentations/${id}/revisions/${open}`).then(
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
  }, [id, open]);
  const restore = async (rev: number) => {
    const here = useLocks.getState().others.map((o) => o.name || 'Someone');
    if (!(await confirmDialog('Restore version', restoreWords(rev, here), 'Restore'))) return;
    setBusy(true);
    try {
      const p = await api<Presentation>(`/presentations/${id}/restore/${rev}`, { method: 'POST' });
      replaceBase(p);
      toast(`Restored version ${rev} as version ${p.rev}.`, 'ok');
      onClose();
    } catch (e) {
      toast(`Could not restore: ${errorText(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  const why = readOnly
    ? `This ${what} cannot be changed now.`
    : dirty
      ? 'Your own changes are not in yet. Press Done, or discard them, and then restore a version.'
      : undefined;
  return (
    <Dialog title="Version history" onClose={onClose}>
      <div className="ph-history" data-phone-history>
        {why && (
          <p className="ph-note" role="status">
            {why}
          </p>
        )}
        {err && <p className="banner red">{err}</p>}
        {!list && !err && <p className="muted">Loading…</p>}
        <ol>
          {list?.slice(0, shown).map((r, i) => {
            const by = owners ? savedByWords(r.savedBy) : savedByText(r.savedBy);
            return (
              <li key={r.rev}>
                <button
                  type="button"
                  aria-expanded={open === r.rev}
                  onClick={() => setOpen(open === r.rev ? undefined : r.rev)}
                >
                  <b>{i === 0 ? 'Now' : when(r.savedAt)}</b>
                  <span className="muted">
                    {[i === 0 && when(r.savedAt), by].filter(Boolean).join(' · ')}
                  </span>
                </button>
                {open === r.rev && (
                  <div data-version={r.rev}>
                    {version ? (
                      <Version p={version} now={i === 0 ? undefined : base} />
                    ) : (
                      <p className="muted">Loading…</p>
                    )}
                    {i > 0 && version && (
                      <button
                        type="button"
                        className="primary"
                        disabled={!!why || busy}
                        onClick={() => void restore(r.rev)}
                      >
                        {busy ? 'Restoring…' : 'Restore this version'}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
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

/** A version's first slides, and how it differs from what the deck is now. */
function Version({ p, now }: { p: Presentation; now?: Presentation }) {
  const slides = p.sections.flatMap((s) => s.slides);
  const changes = useMemo(() => now && draftChanges(p, now), [p, now]);
  const n = changes?.slides.length ?? 0;
  const words = changes && [
    n ? `${n} slide${n === 1 ? ' is' : 's are'} different now` : '',
    changes.moved ? 'the order is different now' : '',
    changes.renamed ? `it was called “${p.title}”` : '',
  ];
  return (
    <>
      <p className="muted">
        {slides.length} slide{slides.length === 1 ? '' : 's'}
        {words?.some(Boolean) ? `; ${words.filter(Boolean).join(', ')}` : ''}.
      </p>
      <div className="ph-history-slides">
        {slides.slice(0, SHOWN).map((s) => (
          <RevisionSlideThumb key={s.id} slide={s} p={p} />
        ))}
      </div>
      {slides.length > SHOWN && <p className="muted">And {slides.length - SHOWN} more.</p>}
    </>
  );
}
