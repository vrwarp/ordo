import {
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  lyricSlide,
  newId,
  type Presentation,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import { drawTextEditingOverlay, hitTestText } from '@ordo/renderer/text/cursor.ts';
import {
  type MouseEvent,
  type TouchEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { DialogHost } from '../../components/DialogHost.tsx';
import { Icon } from '../../components/Icons.tsx';
import { lazyPart } from '../../components/lazyPart.tsx';
import { useKeyboardUp } from '../../components/viewport.ts';
import { chunk } from '../../pages.ts';
import { uploadMedia } from '../../services/upload.ts';
import { toast } from '../../state/toasts.ts';
import { goBack } from '../compact/trail.ts';
import { typeText } from '../editor/actions.ts';
import { ClosedBar, NotYoursBar } from '../editor/ClosedBar.tsx';
import { SlidePic } from '../editor/DeckTools.tsx';
import {
  change,
  selectSlide,
  setTextRange,
  startInlineEditing,
  stopInlineEditing,
  useEditor,
} from '../editor/editorStore.ts';
import { LookPreviews } from '../editor/LookPreviews.tsx';
import { updateObject, updateSlide } from '../editor/ops.ts';
import { selectionParas } from '../editor/ops/text.ts';
import { listChoice } from '../editor/ParagraphStrip.tsx';
import {
  DraftConfirmModal,
  DraftHeaderTitle,
  type DraftModalMode,
  useDraftEditing,
  useSavedBanner,
} from '../editor/phone/PhoneParts.tsx';
import { PhoneTextBar } from '../editor/phone/PhoneTextBar.tsx';
import { done } from '../editor/phoneDraft.ts';
import { shiftSlide } from '../editor/slidePicks.ts';
import { textFormat, textObjectStyle } from '../editor/textFormat.ts';
import { useClosed } from '../editor/useDeckEditing.ts';

const HISTORY = chunk('../editor/phone/PhoneHistory.tsx', () =>
  import('../editor/phone/PhoneHistory.tsx').then((m) => m.default),
);
const tools = () => import('../editor/phone/PhoneTextTools.tsx');
const inSheet = { loading: <p className="muted">Loading…</p> };
const TextTools = lazyPart('text-tools', tools, (m) => m.PhoneTextTools, inSheet);
const ColourTool = lazyPart('text-colour', tools, (m) => m.PhoneColour, inSheet);

const CARET_BLINK_MS = 530;

type FlatEntry = { sectionIdx: number; slideIdx: number; flatIdx: number; slide: Slide };
type TextSel = { start: number; end: number };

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
 * keeps the live rendered slide completely unobstructed with a desktop-style caret & selection overlay
 * directly on the slide, paired with a synced 1.5-line non-WYSIWYG text box above the keyboard for
 * crisp mobile fine-tuning, plus auto-expanding speaker notes and bottom-thumbbar slide stepping.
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
  const [savedText, flashSaved] = useSavedBanner();
  const [confirmMode, setConfirmMode] = useState<DraftModalMode>();
  const [uploading, setUploading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [looksOpen, setLooksOpen] = useState(false);
  const [textSheet, setTextSheet] = useState<'colour' | 'tools'>();
  const [activeObjId, setActiveObjId] = useState<string | undefined>();
  const [sel, setSel] = useState<TextSel>({ start: 0, end: 0 });
  const [caretVisible, setCaretVisible] = useState(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const caretCanvasRef = useRef<HTMLCanvasElement>(null);
  const dockRef = useRef<HTMLTextAreaElement>(null);
  const pendingSel = useRef<TextSel | null>(null);
  const tapLockUntil = useRef(0);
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

  const [currentId, setCurrentId] = useState<string | undefined>(() => {
    try {
      const raw = sessionStorage.getItem('ordo.editSlide');
      if (raw) {
        sessionStorage.removeItem('ordo.editSlide');
        const parsed = JSON.parse(raw) as { id?: string; slideId?: string };
        if (parsed.id === id && parsed.slideId) return parsed.slideId;
      }
    } catch {
      /* ignore storage errors */
    }
    return storeSlideId ?? flat[0]?.slide.id;
  });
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
    selectSlide(slideId);
    body.current?.scrollTo({ top: 0 });
  };

  const step = (delta: -1 | 1) => {
    const next = flat[index + delta];
    if (next) goToSlide(next.slide.id);
  };

  const finishEditing = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    setActiveObjId(undefined);
  };

  const syncDockSelection = (el: HTMLTextAreaElement, force = false) => {
    if (!force && performance.now() < tapLockUntil.current) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    setSel((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  };

  const placeDockCaret = (dock: HTMLTextAreaElement, start: number, end: number) => {
    tapLockUntil.current = performance.now() + 140;
    dock.focus({ preventScroll: true });
    dock.setSelectionRange(start, end);
    // Android Chrome IME can snap the caret to the end on the frame after focus(); re-assert our tapped offset.
    requestAnimationFrame(() => {
      if (dockRef.current === dock && document.activeElement === dock) {
        dock.setSelectionRange(start, end);
      }
    });
    setTimeout(() => {
      if (
        dockRef.current === dock &&
        document.activeElement === dock &&
        performance.now() <= tapLockUntil.current + 40
      ) {
        dock.setSelectionRange(start, end);
      }
    }, 60);
  };

  // Tap directly on a text box on the WYSIWYG slide: hit-test the exact character offset and
  // place the caret there while focusing the 1.5-line fine-tuning text box above the keyboard.
  const onTapTextBox = (obj: TextObject, e: MouseEvent<HTMLButtonElement>) => {
    let offset = obj.text.length;
    const stage = stageRef.current;
    const canvas = caretCanvasRef.current;
    if (stage && canvas) {
      const rect = stage.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const slideX = ((e.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
        const slideY = ((e.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          offset = hitTestText(ctx, obj, slideX, slideY);
        }
      }
    }
    const nextSel = { start: offset, end: offset };
    setActiveObjId(obj.id);
    setSel(nextSel);
    pendingSel.current = nextSel;
    const dock = dockRef.current;
    if (dock) {
      placeDockCaret(dock, offset, offset);
      pendingSel.current = null;
    }
  };

  // Sync editorStore inline editing state so shared PhoneTextBar commands (Bold, Italic, Size, Color, Align, List) target this text box.
  useEffect(() => {
    if (!activeObjId || off) {
      stopInlineEditing();
      return;
    }
    startInlineEditing(activeObjId, pendingSel.current ?? { start: 0, end: 0 });
    return stopInlineEditing;
  }, [activeObjId, off]);

  useEffect(() => {
    if (!activeObjId || off) return;
    setTextRange({ start: sel.start, end: sel.end, caret: sel.end });
  }, [activeObjId, off, sel.start, sel.end]);

  // When the 1.5-line dock mounts after tapping a text box, focus it and apply the tapped caret offset.
  // biome-ignore lint/correctness/useExhaustiveDependencies: placeDockCaret is stable for mount
  useEffect(() => {
    if (!activeObjId || !pendingSel.current) return;
    const dock = dockRef.current;
    if (!dock) return;
    const { start, end } = pendingSel.current;
    pendingSel.current = null;
    placeDockCaret(dock, start, end);
  }, [activeObjId]);

  // Blink the WYSIWYG caret on the slide preview (same cadence as desktop InlineText.tsx).
  // biome-ignore lint/correctness/useExhaustiveDependencies: restart blink on caret or text change
  useEffect(() => {
    if (!activeObj || off) return;
    setCaretVisible(true);
    const timer = setInterval(() => setCaretVisible((v) => !v), CARET_BLINK_MS);
    return () => clearInterval(timer);
  }, [activeObj?.id, activeObj?.text, sel.start, sel.end, off]);

  // Draw the WYSIWYG selection highlight and blinking caret directly over the live rendered slide.
  useLayoutEffect(() => {
    const canvas = caretCanvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const rect = stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    if (!activeObj || off) return;
    const scaleX = w / LOGICAL_WIDTH;
    const scaleY = h / LOGICAL_HEIGHT;
    const b = activeObj.box;
    ctx.save();
    ctx.scale(scaleX, scaleY);
    if (b.rotation) {
      ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
      ctx.rotate((b.rotation * Math.PI) / 180);
      ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2));
    }
    drawTextEditingOverlay(ctx, activeObj, {
      start: sel.start,
      end: sel.end,
      caret: sel.end,
      showCaret: caretVisible,
    });
    ctx.restore();
  }, [activeObj, sel.start, sel.end, caretVisible, off]);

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
    if (ok) flashSaved('Saved to deck');
    return ok;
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

  const isDirty = !off && dirty;
  const showSaved = !isDirty && !!savedText;
  const activeRange = activeObj
    ? {
        start: Math.min(sel.start, activeObj.text.length),
        end: Math.min(sel.end, activeObj.text.length),
      }
    : { start: 0, end: 0 };
  const activeFmt =
    activeObj && slide
      ? textFormat({
          o: activeObj,
          range: activeRange,
          off,
          setStyle: textObjectStyle(activeObj.id, (fn, key) =>
            change((q) => updateObject(q, slide.id, activeObj.id, fn), key),
          ),
          target: activeObj.id,
        })
      : undefined;
  const activeList = activeObj
    ? listChoice(selectionParas(activeObj, activeRange.start, activeRange.end).para.bullet) !== 'none'
    : false;
  const closeTextSheet = () => {
    setTextSheet(undefined);
    requestAnimationFrame(() => dockRef.current?.focus({ preventScroll: true }));
  };

  return (
    <div className="ph-ed ph-deck" data-deck-editor>
      <header className={`ph-top${isDirty ? ' is-dirty' : showSaved ? ' is-saved' : ''}`}>
        <button
          type="button"
          className="ghost ph-icon"
          aria-label="Back"
          onClick={() => (isDirty ? setConfirmMode('leave') : goBack({ name: 'edit', id }))}
        >
          <Icon name="chevronLeft" size={24} />
        </button>
        <DraftHeaderTitle
          id={id}
          title={p.title || 'Untitled deck'}
          dirty={isDirty}
          savedText={savedText}
          onReview={() => setConfirmMode('save')}
        />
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
              className={showSaved ? 'ph-done is-saved' : 'primary ph-done'}
              disabled={!dirty || busy || saving}
              onClick={() => setConfirmMode('save')}
            >
              {busy ? 'Saving…' : showSaved ? '✓ Saved' : 'Save'}
            </button>
          </>
        )}
      </header>
      <div className="ph-body" ref={body} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {off ? (
          <ClosedBar p={p} why={closed} unsaved={dirty} />
        ) : (
          notYours && dirty && !saving && <NotYoursBar p={p} />
        )}
        {slide && entry ? (
          <div className={`ph-deck-single${slide.hidden ? ' is-hidden' : ''}`} data-deck-slide={slide.id}>
            <div className="ph-deck-stage" ref={stageRef} data-deck-preview>
              <SlidePic deck={p} slide={slide} width={640} />
              <canvas
                ref={caretCanvasRef}
                className="ph-deck-caret-canvas"
                data-deck-caret-canvas
                aria-hidden="true"
              />
              {slide.hidden && <span className="ph-deck-hidden-badge">Hidden</span>}
              {!off &&
                texts.map((obj, ti) => (
                  <button
                    key={obj.id}
                    type="button"
                    className={`ghost ph-deck-hit${activeObjId === obj.id ? ' is-active' : ''}${obj.text.trim() ? '' : ' is-empty'}`}
                    data-deck-hit={obj.id}
                    aria-label={`Edit ${fieldLabel(ti, texts.length)}`}
                    style={{
                      left: `${clampPct((obj.box.x / LOGICAL_WIDTH) * 100)}%`,
                      top: `${clampPct((obj.box.y / LOGICAL_HEIGHT) * 100)}%`,
                      width: `${clampPct((obj.box.w / LOGICAL_WIDTH) * 100)}%`,
                      height: `${clampPct((obj.box.h / LOGICAL_HEIGHT) * 100)}%`,
                    }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => onTapTextBox(obj, e)}
                  >
                    {!obj.text.trim() && (
                      <span className="ph-deck-hit-empty">
                        Tap to add {fieldLabel(ti, texts.length).toLowerCase()}
                      </span>
                    )}
                  </button>
                ))}
            </div>

            {texts.length === 0 ? (
              <p className="ph-deck-hint">Image slide</p>
            ) : (
              !off && <p className="ph-deck-hint">Tap text on the slide to edit</p>
            )}

            <div className="ph-deck-fields">
              <label className="ph-deck-field ph-deck-notes-field">
                <span>Speaker notes</span>
                <textarea
                  rows={2}
                  dir="auto"
                  disabled={off}
                  placeholder="Notes for this slide…"
                  value={slide.notes ?? ''}
                  onFocus={() => setActiveObjId(undefined)}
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
        {!off && slide && activeObj && activeFmt ? (
          <div
            className={`ph-deck-dock${up ? ' is-kb-up' : ''}`}
            data-deck-dock
            role="region"
            aria-label="Fine-tune text"
          >
            <div className="ph-deck-dock-row">
              <textarea
                ref={dockRef}
                className="ph-deck-dock-input"
                data-deck-dock-input
                aria-label={`Fine-tune ${fieldLabel(activeObjIdx, texts.length)}`}
                dir="auto"
                value={activeObj.text}
                onSelect={(e) => syncDockSelection(e.currentTarget)}
                onKeyUp={(e) => syncDockSelection(e.currentTarget)}
                onClick={(e) => syncDockSelection(e.currentTarget)}
                onChange={(e) => {
                  typeText(activeObj.id, e.target.value, e.target.selectionEnd);
                  syncDockSelection(e.currentTarget, true);
                }}
                onBlur={(e) => {
                  if (textSheet) return;
                  const next = e.relatedTarget;
                  if (!(next instanceof HTMLElement) || !next.closest('[data-deck-hit], [data-deck-dock]')) {
                    setActiveObjId(undefined);
                  }
                }}
              />
            </div>
            <PhoneTextBar f={activeFmt} off={off} list={activeList} onSheet={setTextSheet} />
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
                <span>Prev</span>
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
      {textSheet && slide && activeObj && activeFmt && (
        <Dialog title={textSheet === 'colour' ? 'Text color' : 'Text'} onClose={closeTextSheet}>
          <p className="ph-scope" data-scope={activeFmt.selected ? 'selection' : 'box'}>
            {activeFmt.selected
              ? `For “${activeObj.text.slice(activeRange.start, activeRange.end).replace(/\s+/g, ' ').trim().slice(0, 40)}”`
              : 'For all of this text'}
          </p>
          {textSheet === 'colour' ? (
            <ColourTool f={activeFmt} onClose={closeTextSheet} />
          ) : (
            <TextTools
              f={activeFmt}
              o={activeObj}
              range={activeRange}
              slide={slide}
              draft={p}
              target={activeObj.id}
              readOnly={off}
              box={activeObj}
            />
          )}
        </Dialog>
      )}
      <DraftConfirmModal
        id={id}
        mode={confirmMode}
        busy={busy}
        onMode={setConfirmMode}
        onSave={finish}
        onLeave={() => goBack({ name: 'edit', id })}
      />
      {historyOpen && (
        <DialogHost
          chunk={HISTORY}
          props={{ id, readOnly: off, onClose: () => setHistoryOpen(false) }}
          name="history"
          title="Version history"
          loading={null}
        />
      )}
    </div>
  );
}
