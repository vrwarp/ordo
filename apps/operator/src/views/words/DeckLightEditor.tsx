import { DEFAULT_LYRIC_STYLE, newId, type Presentation, type Slide, type TextObject } from '@ordo/domain';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { useKeyboardUp } from '../../components/viewport.ts';
import { uploadMedia } from '../../services/upload.ts';
import { toast } from '../../state/toasts.ts';
import { goBack } from '../compact/trail.ts';
import { ClosedBar, NotYoursBar } from '../editor/ClosedBar.tsx';
import { SlidePic } from '../editor/DeckTools.tsx';
import { change, useEditor } from '../editor/editorStore.ts';
import { moveSlide, updateSlide } from '../editor/ops.ts';
import { useDraftEditing, WaitsBar } from '../editor/phone/PhoneParts.tsx';
import { done } from '../editor/phoneDraft.ts';
import { useClosed } from '../editor/useDeckEditing.ts';

const PhoneHistory = lazy(() => import('../editor/phone/PhoneHistory.tsx'));

type FlatEntry = { sectionIdx: number; slideIdx: number; flatIdx: number; slide: Slide };

function textObjectsSorted(slide: Slide): TextObject[] {
  return slide.objects
    .filter((o): o is TextObject => o.type === 'text')
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

function fieldLabel(index: number, total: number): string {
  if (total === 1) return 'Slide text';
  if (index === 0) return 'Primary text';
  if (index === 1) return 'Subtitle / Reference';
  return `Text box ${index + 1}`;
}

/**
 * Zero-canvas Light Deck Editor for non-song decks (Sermon, Announcements, Slide decks):
 * lets pastors and volunteers fix text boxes, edit speaker notes, hide/show slides, reorder slides,
 * and append photo or text slides on a phone while preserving desktop layout and theme positions.
 */
export default function DeckLightEditor({ p }: { p: Presentation }) {
  const { id } = p;
  const closed = useClosed(id);
  useDraftEditing(id, !closed);
  const dirty = useEditor((s) => s.dirty);
  const saving = useEditor((s) => s.saving);
  const notYours = useEditor((s) => s.notYours);
  const up = useKeyboardUp();
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const flat = useMemo<FlatEntry[]>(() => {
    const out: FlatEntry[] = [];
    let flatIdx = 0;
    p.sections.forEach((sec, sectionIdx) => {
      sec.slides.forEach((slide, slideIdx) => {
        out.push({ sectionIdx, slideIdx, flatIdx: flatIdx++, slide });
      });
    });
    return out;
  }, [p]);

  const [expandedId, setExpandedId] = useState<string | undefined>(() => flat[0]?.slide.id);
  const off = !!closed;

  const finish = async () => {
    setBusy(true);
    const ok = await done(id);
    setBusy(false);
    if (ok) toast('Your changes are in the deck.', 'ok');
  };

  const updateText = (slideId: string, objId: string, text: string) => {
    change((q) =>
      updateSlide(q, slideId, (s) => ({
        ...s,
        objects: s.objects.map((o) => (o.id === objId && o.type === 'text' ? { ...o, text } : o)),
      })),
    );
  };

  const updateNotes = (slideId: string, notes: string) => {
    change((q) => updateSlide(q, slideId, (s) => ({ ...s, notes })));
  };

  const toggleHide = (slideId: string, hidden: boolean) => {
    change((q) => updateSlide(q, slideId, (s) => ({ ...s, hidden })));
  };

  const nudge = (from: FlatEntry, delta: -1 | 1) => {
    const target = flat[from.flatIdx + delta];
    if (!target) return;
    change((q) => moveSlide(q, from.slide.id, q.sections[target.sectionIdx]!.id, target.slideIdx));
  };

  const addTextSlide = () => {
    const slideId = newId();
    const newSlide: Slide = {
      id: slideId,
      notes: '',
      objects: [
        {
          id: newId(),
          type: 'text',
          box: { x: 0.08, y: 0.28, w: 0.84, h: 0.28, rotation: 0 },
          text: 'New slide',
          style: { ...DEFAULT_LYRIC_STYLE },
          opacity: 1,
        },
      ],
    };
    change((q) => {
      if (!q.sections.length) {
        return {
          ...q,
          sections: [{ id: newId(), label: 'Slides', short: 'S', slides: [newSlide] }],
        };
      }
      const last = q.sections.length - 1;
      return {
        ...q,
        sections: q.sections.map((sec, i) =>
          i === last ? { ...sec, slides: [...sec.slides, newSlide] } : sec,
        ),
      };
    });
    setExpandedId(slideId);
  };

  const onPhotoPicked = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const m = await uploadMedia(file, {}, () => undefined);
      const slideId = newId();
      const newSlide: Slide = {
        id: slideId,
        backgroundMediaId: m.id,
        notes: '',
        objects: [],
      };
      change((q) => {
        if (!q.sections.length) {
          return {
            ...q,
            sections: [{ id: newId(), label: 'Slides', short: 'S', slides: [newSlide] }],
          };
        }
        const last = q.sections.length - 1;
        return {
          ...q,
          sections: q.sections.map((sec, i) =>
            i === last ? { ...sec, slides: [...sec.slides, newSlide] } : sec,
          ),
        };
      });
      setExpandedId(slideId);
      toast(`Added “${m.name}” as a slide.`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Photo upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="ph-ed ph-deck" data-deck-editor>
      <header className="ph-top">
        <button
          type="button"
          className="ghost ph-icon"
          aria-label="Back"
          onClick={() => goBack({ name: 'edit', id })}
        >
          <Icon name="chevronLeft" size={24} />
        </button>
        <div className="ph-deck-head-text">
          <h1 className="ph-title">Edit Deck</h1>
          <span className="ph-deck-sub" dir="auto">
            {p.title || 'Untitled deck'} · Layout preserved
          </span>
        </div>
        {!off && (
          <>
            <button
              type="button"
              className="ghost ph-icon"
              aria-label="Revision history"
              aria-haspopup="dialog"
              onClick={() => setHistoryOpen(true)}
            >
              <Icon name="moreHorizontal" size={22} />
            </button>
            <button
              type="button"
              className="primary ph-done"
              disabled={!dirty || busy || saving}
              onClick={() => void finish()}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
      </header>
      <div className="ph-body">
        {off ? (
          <ClosedBar p={p} why={closed} unsaved={dirty} />
        ) : (
          <>
            {notYours && dirty && !saving && <NotYoursBar p={p} />}
            {dirty && <WaitsBar id={id} />}
          </>
        )}
        <div className="ph-deck-list">
          {flat.map((entry) => {
            const { slide, flatIdx } = entry;
            const texts = textObjectsSorted(slide);
            const expanded = expandedId === slide.id;
            const isFirst = flatIdx === 0;
            const isLast = flatIdx === flat.length - 1;
            return (
              <section
                key={slide.id}
                className={`ph-deck-card${expanded ? ' is-expanded' : ''}${slide.hidden ? ' is-hidden' : ''}`}
                data-deck-slide={slide.id}
              >
                <div className="ph-deck-card-head">
                  <button
                    type="button"
                    className="ghost ph-deck-card-toggle"
                    aria-expanded={expanded}
                    onClick={() => setExpandedId(expanded ? undefined : slide.id)}
                  >
                    <strong>Slide {flatIdx + 1}</strong>
                    {slide.hidden && <span className="tag">Hidden</span>}
                  </button>
                  {expanded ? (
                    <button
                      type="button"
                      className="ghost ph-deck-collapse"
                      onClick={() => setExpandedId(undefined)}
                    >
                      Done
                    </button>
                  ) : (
                    !off && (
                      <button
                        type="button"
                        className="ghost ph-deck-quick-hide"
                        onClick={() => toggleHide(slide.id, !slide.hidden)}
                      >
                        {slide.hidden ? 'Show' : 'Hide'}
                      </button>
                    )
                  )}
                </div>
                {expanded ? (
                  <div className="ph-deck-fields">
                    {texts.length === 0 && (
                      <div className="ph-deck-thumb">
                        <SlidePic deck={p} slide={slide} width={480} />
                      </div>
                    )}
                    {texts.map((obj, ti) => (
                      <label key={obj.id} className="ph-deck-field">
                        <span>{fieldLabel(ti, texts.length)}</span>
                        <textarea
                          rows={ti === 0 ? 3 : 2}
                          dir="auto"
                          disabled={off}
                          value={obj.text}
                          onChange={(e) => updateText(slide.id, obj.id, e.target.value)}
                        />
                      </label>
                    ))}
                    <label className="ph-deck-field">
                      <span>Speaker notes</span>
                      <textarea
                        rows={2}
                        dir="auto"
                        disabled={off}
                        placeholder="Notes for this slide…"
                        value={slide.notes ?? ''}
                        onChange={(e) => updateNotes(slide.id, e.target.value)}
                      />
                    </label>
                    {!off && (
                      <div className="ph-deck-actions">
                        <button
                          type="button"
                          className="ph-deck-act-hide"
                          onClick={() => toggleHide(slide.id, !slide.hidden)}
                        >
                          <Icon name={slide.hidden ? 'eye' : 'eyeOff'} size={16} />
                          <span>{slide.hidden ? 'Show slide' : 'Hide slide'}</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Move Slide ${flatIdx + 1} up`}
                          disabled={isFirst}
                          onClick={() => nudge(entry, -1)}
                        >
                          <Icon name="arrowUp" size={18} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move Slide ${flatIdx + 1} down`}
                          disabled={isLast}
                          onClick={() => nudge(entry, 1)}
                        >
                          <Icon name="arrowDown" size={18} />
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="ghost ph-deck-summary"
                    onClick={() => setExpandedId(slide.id)}
                  >
                    {texts[0]?.text ? (
                      <span className="ph-deck-sum-title" dir="auto">
                        {texts[0].text}
                      </span>
                    ) : (
                      <span className="ph-deck-sum-title muted">Image slide</span>
                    )}
                    {texts[1]?.text && (
                      <span className="ph-deck-sum-sub" dir="auto">
                        {texts[1].text}
                      </span>
                    )}
                    {slide.notes?.trim() && (
                      <span className="ph-deck-sum-note" dir="auto">
                        <Icon name="fileText" size={14} />
                        <span>{slide.notes.trim()}</span>
                      </span>
                    )}
                  </button>
                )}
              </section>
            );
          })}
        </div>
      </div>
      {!off && (
        <footer className="ph-foot">
          {up ? (
            <div className="ph-bar" role="toolbar" aria-label="Keyboard actions">
              <button
                type="button"
                className="ghost ph-kb-done"
                onClick={() => (document.activeElement as HTMLElement | null)?.blur()}
              >
                <Icon name="check" size={18} /> Done typing
              </button>
            </div>
          ) : (
            <div className="ph-deck-addbar">
              <button type="button" disabled={uploading} onClick={() => fileInput.current?.click()}>
                <Icon name="image" size={18} />
                <span>{uploading ? 'Uploading…' : 'Photo slide'}</span>
              </button>
              <button type="button" onClick={addTextSlide}>
                <Icon name="plus" size={18} />
                <span>Text slide</span>
              </button>
            </div>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void onPhotoPicked(f);
            }}
          />
        </footer>
      )}
      <Suspense>
        {historyOpen && <PhoneHistory id={id} readOnly={off} onClose={() => setHistoryOpen(false)} />}
      </Suspense>
    </div>
  );
}
