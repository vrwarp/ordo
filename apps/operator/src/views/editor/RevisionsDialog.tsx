import { api } from '@ordo/client';
import { dressedSlide, type Presentation, type Slide } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import type { RevisionInfo } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { useMediaLookup } from '../../hooks.ts';
import { savedByText } from '../../lib/savedBy.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useHasOwners } from '../../lib/access.ts';
import { useAppMode } from '../../components/appMode.ts';
import { useLocks } from '../../state/slideLocks.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { discardPresentationById, flushDeck, replaceBase, save, useEditor } from './editorStore.ts';

export function RevisionSlideThumb({ slide, p }: { slide: Slide; p: Presentation }) {
  const media = useMediaLookup();
  const bgId = shownBackground(p, slide);
  const url = useThumb(
    dressedSlide(p, slide),
    {
      isSong: p.kind === 'song',
      presentationId: p.id,
      media,
      bg: bgId ? stillHash(media(bgId)) : undefined,
      width: 320,
    },
    true,
  );
  return (
    <div className="rev-preview-thumb">
      {url ? <img src={url} alt="" draggable={false} /> : <div className="ph" />}
    </div>
  );
}

/**
 * Who saved a version, with accounts: the person's name, without the role and address the hub writes beside it; one saved
 * with a PIN has no name.
 */
export function savedByWords(by: string | undefined): string {
  if (!by) return '';
  const name = by.replace(/\s*\([^()]*@[^()]*\)$/, '');
  return name === by && /^[a-z]+@\S+$/.test(by) ? 'With a PIN' : name;
}

/** What bringing back version `rev` asks first. `here`: who else has the deck open now. */
export function restoreWords(rev: number, here: readonly string[]): string {
  const who =
    here.length === 1
      ? `${here[0]} has this deck open. `
      : here.length
        ? `${here.length > 3 ? `${here.slice(0, 3).join(', ')}, and others` : here.length === 2 ? `${here[0]} and ${here[1]}` : `${here[0]}, ${here[1]}, and ${here[2]}`} have this deck open. `
        : '';
  return `${who}Restore version ${rev}? It becomes the newest version; previous versions stay in version history.`;
}

/** The slides of a version the preview draws. */
const SHOWN = 12;

/** The version history: the list, the chosen version's slides, and Restore (prd/05). */
export function RevisionsDialog({
  id,
  onClose,
  readOnly,
}: {
  id: string;
  onClose: () => void;
  /** The live service has the deck. */
  readOnly: boolean;
}) {
  const { decks } = useAppMode();
  const owners = useHasOwners();
  const draft = useEditor((s) => s.draft);
  const baseRev = useEditor((s) => (s.id === id ? s.base?.rev : undefined));
  const dirty = useEditor((s) => s.id === id && s.dirty);
  const saving = useEditor((s) => s.id === id && s.saving);
  const [list, setList] = useState<RevisionInfo[]>();
  const [selectedRev, setSelectedRev] = useState<number>();
  const [preview, setPreview] = useState<Presentation>();
  const [previewLoading, setPreviewLoading] = useState(false);
  const [err, setErr] = useState<string>();

  useEffect(() => {
    api<RevisionInfo[]>(`/presentations/${id}/revisions`).then(
      (revs) => {
        const items = Array.isArray(revs) ? revs : [];
        setList(items);
        if (items[0]) setSelectedRev(items[0].rev);
      },
      (e) => setErr(errorText(e)),
    );
  }, [id]);

  useEffect(() => {
    if (selectedRev === undefined) return;
    let alive = true;
    setPreviewLoading(true);
    api<Presentation>(`/presentations/${id}/revisions/${selectedRev}`).then(
      (p) => {
        if (!alive) return;
        if (p && typeof p === 'object' && Array.isArray((p as Presentation).sections)) {
          setPreview(p);
        } else if (draft?.id === id && draft?.rev === selectedRev) {
          setPreview(draft);
        } else {
          setPreview(undefined);
        }
        setPreviewLoading(false);
      },
      () => {
        if (!alive) return;
        setPreview(draft?.id === id && draft?.rev === selectedRev ? draft : undefined);
        setPreviewLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [id, selectedRev, draft]);

  const restore = async (rev: number) => {
    const here = useLocks.getState().others.map((o) => o.name || 'Someone');
    const text = restoreWords(rev, here);
    if (
      !(await confirmDialog(
        'Restore version',
        dirty && !decks ? `${text} Your unsaved changes are saved first.` : text,
        'Restore',
      ))
    )
      return;
    // Decks says that every change is saved: what was typed just now is, before the older version comes back.
    if (decks) await flushDeck(id);
    if (decks && useEditor.getState().dirty) {
      toast('Not restored: your last changes are not saved yet. Try again in a moment.', 'warn', 8000);
      return;
    }
    // A save that cannot go through says why; the unsaved changes stay.
    if (!decks && dirty && !(await save())) return;
    try {
      const p = await api<Presentation>(`/presentations/${id}/restore/${rev}`, { method: 'POST' });
      replaceBase(p);
      toast(`Restored version ${rev} as version ${p.rev}.`, 'ok');
      onClose();
    } catch (e) {
      toast(`Could not restore: ${errorText(e)}`, 'error');
    }
  };

  const discardUnsaved = async () => {
    if (
      !(await confirmDialog(
        'Discard unsaved changes',
        `Discard the unsaved changes to “${draft?.title ?? 'this presentation'}” and go back to version ${baseRev ?? list?.[0]?.rev ?? 1}?`,
        'Discard',
        true,
      ))
    )
      return;
    await discardPresentationById(id);
    toast('Discarded unsaved changes.', 'ok');
    onClose();
  };

  const previewSections = Array.isArray(preview?.sections) ? preview.sections : [];
  const previewSlides = previewSections.flatMap((sec) => (Array.isArray(sec.slides) ? sec.slides : []));
  const isCurrent = list?.[0]?.rev === selectedRev;

  return (
    <Dialog title="Version history" onClose={onClose} width={860}>
      {dirty && (
        <div className="banner row" style={{ marginBottom: 10 }} data-unsaved-revisions-banner>
          <span className="grow">
            You have unsaved changes since version {baseRev ?? list?.[0]?.rev ?? 1}.
          </span>
          <button
            type="button"
            className="small danger"
            disabled={saving}
            onClick={() => void discardUnsaved()}
          >
            Discard changes
          </button>
          {!readOnly && (
            <button
              type="button"
              className="small primary"
              disabled={saving}
              onClick={async () => {
                if (await save()) onClose();
              }}
            >
              {saving ? 'Saving…' : 'Save now'}
            </button>
          )}
        </div>
      )}
      {readOnly && (
        <div className="banner" style={{ marginBottom: 10 }} data-restore-why>
          This deck is in the live service. You can restore a version when the service has ended.
        </div>
      )}
      {err && <div className="banner red">{err}</div>}
      {!list && !err && <span className="muted">Loading…</span>}
      {list && list.length === 0 && <span className="muted">No versions yet.</span>}
      {list && list.length > 0 && (
        <div className="rev-visual-layout">
          <div className="rev-timeline-col">
            <table className="list">
              <tbody>
                {list.map((r, i) => (
                  <tr
                    key={r.rev}
                    className={selectedRev === r.rev ? 'rev-row-selected' : ''}
                    onClick={() => setSelectedRev(r.rev)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      <button
                        type="button"
                        className="small ghost"
                        aria-pressed={selectedRev === r.rev}
                        aria-label={`Version ${r.rev}`}
                      >
                        <b>#{r.rev}</b>
                      </button>{' '}
                      {i === 0 && <span className="tag green">Current</span>}
                    </td>
                    <td className="small">{new Date(r.savedAt).toLocaleString()}</td>
                    <td className="muted small" title={owners ? undefined : r.savedBy}>
                      {owners ? savedByWords(r.savedBy) : savedByText(r.savedBy)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rev-preview-col">
            {previewLoading ? (
              <span className="muted small">Loading…</span>
            ) : preview ? (
              <div className="col" style={{ gap: 10 }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong>Version {preview.rev}</strong>
                    <div className="muted small">
                      “{preview.title}” · {previewSlides.length} slide{previewSlides.length === 1 ? '' : 's'}{' '}
                      across {previewSections.length} section{previewSections.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  {!isCurrent && selectedRev !== undefined && (
                    <button
                      type="button"
                      className="primary small"
                      disabled={readOnly}
                      onClick={() => void restore(selectedRev)}
                    >
                      Restore version {selectedRev}
                    </button>
                  )}
                </div>
                <div className="rev-thumb-grid">
                  {previewSlides.slice(0, SHOWN).map((sl, idx) => (
                    <div key={sl.id} className="col" style={{ gap: 3 }}>
                      <RevisionSlideThumb slide={sl} p={preview} />
                      <span className="muted" style={{ fontSize: 10 }}>
                        Slide {idx + 1}
                      </span>
                    </div>
                  ))}
                </div>
                {previewSlides.length > SHOWN && (
                  <span className="muted small">…and {previewSlides.length - SHOWN} more</span>
                )}
              </div>
            ) : (
              <span className="muted small">Choose a version to see its slides.</span>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
