import { api } from '@ordo/client';
import { newId, type Presentation } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { freeName } from '../../lib/copyName.ts';
import { samplePicture } from '../../lib/samplePicture.ts';
import { nameForNextUse } from '../../lib/nextUse.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';
import { SlidePic } from '../editor/DeckTools.tsx';

/** Booth's way to a template (design/50 §8): Booth's own and everyone's. What is made from one is Booth's. */
export function FromTemplateDialog({ folderId, onClose }: { folderId?: string; onClose: () => void }) {
  const [list, setList] = useState<Presentation[]>();
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Presentation[]>('/templates').then(setList, (e) => setFailed(errorText(e)));
  }, []);
  const start = async (t: Presentation) => {
    setBusy(true);
    const { createdAt: _c, updatedAt: _u, folderId: _f, meta, ...rest } = structuredClone(t);
    const { template: _t, ...bare } = meta;
    try {
      const saved = await api<Presentation>(`/presentations?copyOf=${encodeURIComponent(t.id)}`, {
        method: 'POST',
        json: {
          ...rest,
          id: newId(),
          rev: 1,
          title: freeName(nameForNextUse(t.title), useLibrary.getState().data.presentations),
          meta: bare,
          ...(folderId ? { folderId } : {}),
        },
      });
      upsertLocal('presentations', saved);
      onClose();
      navigate({ name: 'edit', id: saved.id });
    } catch (e) {
      toast(`Could not start from “${t.title}”: ${errorText(e)}`, 'error');
      setBusy(false);
    }
  };
  return (
    <Dialog title="Start from a template" onClose={onClose} width={760}>
      {failed && <div className="banner red">{failed}</div>}
      {!list && !failed && <p className="muted">Looking for templates…</p>}
      {list?.length === 0 && (
        <p className="muted">
          Booth has no templates yet. In Decks, open a deck that turned out well and choose “Save as
          template…” in its File menu.
        </p>
      )}
      {!!list?.length && (
        <div className="from-template">
          {list.map((t) => {
            const slide = t.sections.flatMap((s) => s.slides).find((s) => !s.hidden);
            return (
              <button
                key={t.id}
                type="button"
                className="ghost"
                disabled={busy}
                data-template={t.id}
                onClick={() => void start(t)}
              >
                {slide && <SlidePic slide={samplePicture(t, slide)} deck={t} />}
                <span className="ellipsis">{t.title}</span>
              </button>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}
