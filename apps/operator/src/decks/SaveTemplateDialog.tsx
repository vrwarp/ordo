import { samplePicture } from '../lib/samplePicture.ts';
import { isTemplate, type Presentation, toAskAbout } from '@ordo/domain';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { Check } from '../components/fields.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { useLibrary } from '../state/library.ts';
import { toast } from '../state/toasts.ts';
import { SlidePic } from '../views/editor/DeckTools.tsx';
import { onEverySlide, type Pasted, pastedOn } from '../views/editor/ops/pasted.ts';
import { shareDeck } from './dialogs.ts';
import { savedDeck } from './download.ts';
import { editHash } from './route.ts';
import {
  asOpened,
  defaultWho,
  type ForWhom,
  madeWords,
  putBack,
  saveTemplate,
  templateName,
  whoChoices,
} from './templates.ts';

/**
 * "Save as template…", and "Save as new template…" of a template (design/50 §4.2, §4.3): its name, who has it, what of the
 * deck stays behind, and the slides that will be in it, to be looked at before others see them.
 */
export function SaveTemplateDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [src, setSrc] = useState<Presentation>();
  useEffect(() => {
    let late = false;
    void savedDeck(id).then((p) => {
      if (late) return;
      if (p) setSrc(p);
      else onClose();
    });
    return () => {
      late = true;
    };
  }, [id, onClose]);
  return src ? <Form src={src} onClose={onClose} /> : null;
}

function Form({ src, onClose }: { src: Presentation; onClose: () => void }) {
  const template = isTemplate(src);
  const names = useLibrary((s) => s.data.presentations);
  const [title, setTitle] = useState(() => (template ? `${src.title} 2` : templateName(src.title)));
  const choices = useMemo(whoChoices, []);
  const [who, setWho] = useState<ForWhom>(defaultWho);
  const [notes, setNotes] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const has = useMemo(() => toAskAbout(src), [src]);
  // What was pasted on the slides one by one, and would be missing on a slide somebody adds.
  const pasted = useMemo(() => pastedOn(src), [src]);
  const [moved, setMoved] = useState<readonly Pasted[]>([]);
  const made = useMemo(() => moved.reduce(onEverySlide, src), [src, moved]);
  const [was, setWas] = useState<Presentation>();
  const [back, setBack] = useState(true);
  useEffect(() => {
    if (template) void asOpened(src).then(setWas);
  }, [src, template]);
  const slides = made.sections.flatMap((s) => s.slides).filter((s) => !s.secondOf && (hidden || !s.hidden));
  const same = names.some((p) => isTemplate(p) && p.title === title.trim());
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    const t = await saveTemplate(made, {
      title: title.trim(),
      who: choices.length ? who : undefined,
      notes,
      hidden,
    });
    if (t && was && back) await putBack(was);
    setBusy(false);
    if (!t) return;
    onClose();
    const open = () => void (location.hash = editHash(t.id));
    if (template) {
      toast(madeWords(t.title, choices.length ? who : undefined), 'ok', 8000);
      open();
    } else
      toast(
        madeWords(t.title, choices.length ? who : undefined),
        'ok',
        12_000,
        who === 'mine' ? { label: 'Share', run: () => shareDeck(t.id) } : { label: 'Open', run: open },
      );
  };
  return (
    <Dialog
      title={template ? 'Save as new template' : 'Save as template'}
      onClose={onClose}
      width={760}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="save-template"
            className="primary"
            disabled={busy || !title.trim() || !slides.length}
          >
            Save template
          </button>
        </>
      }
    >
      <form id="save-template" className="col save-template" onSubmit={(e) => void save(e)}>
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            autoFocus
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {same && <p className="muted small">There is a template with this name already.</p>}
        {choices.length > 0 && (
          <label className="field">
            <span>Who can use it</span>
            <select value={who} onChange={(e) => setWho(e.target.value as ForWhom)}>
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {has.notes > 0 && (
          <Check
            label={`Keep the speaker notes (on ${has.notes} slide${has.notes === 1 ? '' : 's'})`}
            value={notes}
            onChange={setNotes}
          />
        )}
        {has.hidden > 0 && (
          <Check
            label={`Keep ${has.hidden === 1 ? 'the hidden slide' : `the ${has.hidden} hidden slides`}`}
            value={hidden}
            onChange={setHidden}
          />
        )}
        {was && (
          <Check
            label={`Put “${was.title}” back as it was when you opened it`}
            value={back}
            onChange={setBack}
          />
        )}
        {pasted.map((x) => {
          const done = moved.includes(x);
          return (
            <div key={x.key} className="banner row wrap" role="status" data-pasted={done ? 'moved' : 'found'}>
              <SlidePic slide={x.picture} deck={src} width={160} />
              <span className="grow" style={{ flexBasis: 220 }}>
                {done
                  ? 'It is on every slide now, and new slides will have it.'
                  : x.background
                    ? `${x.on} of ${x.of} slides have this background, but new slides won’t have it.`
                    : `This is on ${x.on} of ${x.of} slides, but new slides won’t have it.`}
              </span>
              <button
                type="button"
                className={done ? 'small' : 'small primary'}
                onClick={() => setMoved((m) => (done ? m.filter((y) => y !== x) : [...m, x]))}
              >
                {done ? 'Undo' : 'Put it on every slide'}
              </button>
            </div>
          );
        })}
        <div className="save-template-slides">
          <span className="muted small">
            {template || who === 'mine' || !choices.length
              ? 'These slides will be in it.'
              : 'These slides will be in it, and others will see them. The words on them stay, as an example.'}
          </span>
          <div className="template-slides">
            {slides.map((s) => (
              <SlidePic key={s.id} slide={samplePicture(made, s)} deck={made} />
            ))}
          </div>
        </div>
      </form>
    </Dialog>
  );
}
