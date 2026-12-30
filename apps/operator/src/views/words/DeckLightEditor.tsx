import {
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  lyricSlide,
  newId,
  type Presentation,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import {
  lazy,
  Suspense,
  type TouchEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Icon } from '../../components/Icons.tsx';
import { useKeyboardUp } from '../../components/viewport.ts';
import { uploadMedia } from '../../services/upload.ts';
import { toast } from '../../state/toasts.ts';
import { goBack } from '../compact/trail.ts';
import { ClosedBar, NotYoursBar } from '../editor/ClosedBar.tsx';
import { SlidePic } from '../editor/DeckTools.tsx';
import { change, selectSlide, useEditor } from '../editor/editorStore.ts';
import { LookPreviews } from '../editor/LookPreviews.tsx';
import { updateSlide } from '../editor/ops.ts';
import { useDraftEditing, WaitsBar } from '../editor/phone/PhoneParts.tsx';
import { done } from '../editor/phoneDraft.ts';
import { shiftSlide } from '../editor/slidePicks.ts';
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

function clampPct(v: number): number {
  return Math.max(0, Math.min(100, v));
}

/**
 * Single-slide WYSIWYG Light Deck Editor for non-song decks (Sermon, Announcements, Slide decks):
 * keeps the live slide preview directly above auto-expanding text and speaker-note fields,
 * with tap-on-preview focus, swipe / bottom-thumbbar stepping, and preserved desktop layout.
 */
export default function DeckLightEditor({ p }: { p: Presentation }) {
  const { id } = p;
  const closed = useClosed(id);
  useDraftEditing(id, !closed);
  const dirty = useEditor((s) => s.dirty);
  const saving = useEditor((s) => s.saving);
  const notYours = useEditor((s) => s.notYours);
  const storeSlideId = useEditor((s) => s.slideId);
  const up = useKeyboardUp();
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [looksOpen, setLooksOpen] = useState(false);
  const [activeObjId, setActiveObjId] = useState<string | undefined>();
  const [inlineEditing, setInlineEditing] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const inlineRef = useRef<HTMLTextAreaElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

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

  const [currentId, setCurrentId] = useState<string | undefined>(() => storeSlideId ?? flat[0]?.slide.id);
  const foundIdx = flat.findIndex((e) => e.slide.id === currentId);
  const index = Math.max(foundIdx, 0);
  const entry = flat[index];
  const slide = entry?.slide;
  const texts = useMemo(() => (slide ? textObjectsSorted(slide) : []), [slide]);
  const activeObjIdx = texts.findIndex((o) => o.id === activeObjId);
  const activeObj = activeObjIdx >= 0 ? texts[activeObjIdx] : undefined;
  const off = !!closed;

  const goToSlide = (slideId: string) => {
    setCurrentId(slideId);
    setActiveObjId(undefined);
    setInlineEditing(false);
    selectSlide(slideId);
    body.current?.scrollTo({ top: 0 });
  };

  const step = (delta: -1 | 1) => {
    const next = flat[index + delta];
    if (next) goToSlide(next.slide.id);
  };

  const startInlineEdit = (objId: string) => {
    setActiveObjId(objId);
    setInlineEditing(true);
  };

  const finishEditing = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    setInlineEditing(false);
    setActiveObjId(undefined);
  };

  useEffect(() => {
    if (inlineEditing && activeObjId) {
      inlineRef.current?.focus({ preventScroll: true });
    }
  }, [inlineEditing, activeObjId]);

  // Fallback for browsers without CSS `field-sizing: content`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measured when slide text or active slide changes
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || CSS.supports('field-sizing', 'content')) return;
    const fit = () => {
      for (const t of el.querySelectorAll<HTMLTextAreaElement>('.ph-deck-field textarea')) {
        t.style.height = 'auto';
        t.style.height = `${t.scrollHeight + 2}px`;
      }
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [p, slide?.id]);

  // Keep the focused field in view when the software keyboard opens or closes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: triggered on keyboard toggle
  useEffect(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement && body.current?.contains(el)) el.scrollIntoView({ block: 'nearest' });
  }, [up]);

  const onTouchStart = (e: TouchEvent) => {
    if (e.target instanceof HTMLElement && e.target.closest('textarea, input, button')) {
      touchStart.current = null;
      return;
    }
    const pt = e.touches[0];
    if (pt) touchStart.current = { x: pt.clientX, y: pt.clientY };
  };

  const onTouchEnd = (e: TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const pt = e.changedTouches[0];
    if (!start || !pt) return;
    const dx = pt.clientX - start.x;
    const dy = pt.clientY - start.y;
    if (Math.abs(dx) >= 56 && Math.abs(dy) < 48) {
      step(dx < 0 ? 1 : -1);
    }
  };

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
    change((q) => shiftSlide(q, from.slide.id, delta), { lockExempt: 'slide' });
  };

  const addTextSlide = () => {
    const newSlide: Slide = lyricSlide('New slide');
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
    goToSlide(newSlide.id);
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
      goToSlide(slideId);
      toast(`Added “${m.name}” as a slide.`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Photo upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const isFirst = index <= 0;
  const isLast = index >= flat.length - 1;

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
      <div className="ph-body" ref={body} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {off ? (
          <ClosedBar p={p} why={closed} unsaved={dirty} />
        ) : (
          <>
            {notYours && dirty && !saving && <NotYoursBar p={p} />}
            {dirty && <WaitsBar id={id} />}
          </>
        )}
        {slide && entry ? (
          <div className={`ph-deck-single${slide.hidden ? ' is-hidden' : ''}`} data-deck-slide={slide.id}>
            <div className="ph-deck-stage" data-deck-preview>
              <SlidePic deck={p} slide={slide} width={640} />
              {slide.hidden && <span className="ph-deck-hidden-badge">Hidden</span>}
              {!off &&
                texts.map((obj, ti) => {
                  const boxStyle = {
                    left: `${clampPct((obj.box.x / LOGICAL_WIDTH) * 100)}%`,
                    top: `${clampPct((obj.box.y / LOGICAL_HEIGHT) * 100)}%`,
                    width: `${clampPct((obj.box.w / LOGICAL_WIDTH) * 100)}%`,
                    height: `${clampPct((obj.box.h / LOGICAL_HEIGHT) * 100)}%`,
                  };
                  if (inlineEditing && activeObjId === obj.id) {
                    return (
                      <textarea
                        key={obj.id}
                        ref={inlineRef}
                        className="ph-deck-inline-edit"
                        data-deck-inline-edit
                        aria-label={`Edit ${fieldLabel(ti, texts.length)} on slide`}
                        dir="auto"
                        style={{ ...boxStyle, textAlign: obj.style.align }}
                        value={obj.text}
                        onChange={(e) => updateText(slide.id, obj.id, e.target.value)}
                      />
                    );
                  }
                  return (
                    <button
                      key={obj.id}
                      type="button"
                      className={`ph-deck-hit${activeObjId === obj.id ? ' is-active' : ''}`}
                      data-deck-hit={obj.id}
                      aria-label={`Edit ${fieldLabel(ti, texts.length)}`}
                      style={boxStyle}
                      onClick={() => startInlineEdit(obj.id)}
                    />
                  );
                })}
            </div>

            <div className="ph-deck-fields">
              {texts.length === 0 ? (
                <p className="ph-deck-image-hint">Image slide</p>
              ) : (
                texts.map((obj, ti) => (
                  <label
                    key={obj.id}
                    className={`ph-deck-field${activeObjId === obj.id ? ' is-active' : ''}`}
                  >
                    <span>{fieldLabel(ti, texts.length)}</span>
                    <textarea
                      rows={2}
                      dir="auto"
                      disabled={off}
                      value={obj.text}
                      onFocus={() => {
                        setActiveObjId(obj.id);
                        setInlineEditing(false);
                      }}
                      onBlur={(e) => {
                        if (
                          e.relatedTarget instanceof HTMLElement &&
                          e.relatedTarget.closest('[data-deck-dock], [data-deck-preview]')
                        )
                          return;
                        setActiveObjId((cur) => (cur === obj.id ? undefined : cur));
                      }}
                      onChange={(e) => updateText(slide.id, obj.id, e.target.value)}
                    />
                  </label>
                ))
              )}

              <label className="ph-deck-field ph-deck-notes-field">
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
            </div>

            {!off && (
              <div className="ph-deck-tools">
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
                    aria-label={`Move Slide ${index + 1} earlier`}
                    disabled={isFirst}
                    onClick={() => nudge(entry, -1)}
                  >
                    <Icon name="arrowUp" size={18} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move Slide ${index + 1} later`}
                    disabled={isLast}
                    onClick={() => nudge(entry, 1)}
                  >
                    <Icon name="arrowDown" size={18} />
                  </button>
                </div>
                <div className="ph-deck-addrow">
                  <button type="button" disabled={uploading} onClick={() => fileInput.current?.click()}>
                    <Icon name="image" size={18} />
                    <span>{uploading ? 'Uploading…' : 'Photo slide'}</span>
                  </button>
                  <button type="button" onClick={addTextSlide}>
                    <Icon name="plus" size={18} />
                    <span>Text slide</span>
                  </button>
                </div>
              </div>
            )}

            <details
              className="ph-deck-looks"
              open={looksOpen}
              onToggle={(e) => setLooksOpen(e.currentTarget.open)}
            >
              <summary>
                <Icon name="monitor" size={16} />
                <span>All screen previews</span>
              </summary>
              {looksOpen && (
                <div className="ph-deck-looks-body">
                  <LookPreviews presentation={p} slideId={slide.id} compact />
                </div>
              )}
            </details>
          </div>
        ) : (
          <div className="ph-deck-empty">
            <p className="muted">This deck has no slides yet.</p>
            {!off && (
              <div className="ph-deck-addrow">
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
          </div>
        )}
      </div>
      <footer className="ph-foot">
        {!off && slide && activeObj ? (
          <div className="ph-deck-dock" data-deck-dock role="region" aria-label="Fine-tune text">
            <textarea
              className="ph-deck-dock-input"
              data-deck-dock-input
              aria-label={`Fine-tune ${fieldLabel(activeObjIdx, texts.length)}`}
              dir="auto"
              value={activeObj.text}
              onFocus={() => setInlineEditing(false)}
              onChange={(e) => updateText(slide.id, activeObj.id, e.target.value)}
            />
            <button
              type="button"
              className="ph-deck-dock-done"
              aria-label="Done"
              onMouseDown={(e) => e.preventDefault()}
              onClick={finishEditing}
            >
              <Icon name="check" size={20} />
            </button>
          </div>
        ) : up ? (
          <div className="ph-bar" role="toolbar" aria-label="Keyboard actions">
            <button type="button" className="ghost ph-kb-done" onClick={finishEditing}>
              <Icon name="check" size={18} /> Done typing
            </button>
          </div>
        ) : (
          flat.length > 0 && (
            <div className="ph-deck-stepper" data-deck-stepper>
              <button type="button" className="ph-deck-step" disabled={isFirst} onClick={() => step(-1)}>
                <Icon name="chevronLeft" size={18} />
                <span>Previous</span>
              </button>
              <span className="ph-deck-position" aria-live="polite" data-slide-position>
                Slide {index + 1} of {flat.length}
              </span>
              <button type="button" className="ph-deck-step" disabled={isLast} onClick={() => step(1)}>
                <span>Next</span>
                <Icon name="chevronRight" size={18} />
              </button>
            </div>
          )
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
      <Suspense>
        {historyOpen && <PhoneHistory id={id} readOnly={off} onClose={() => setHistoryOpen(false)} />}
      </Suspense>
    </div>
  );
}
