import {
  cellTextObject,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Presentation,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import {
  lazy,
  type MouseEvent,
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AlignIcon } from '../../components/AlignIcons.tsx';
import { rgbaCssString } from '../../components/colorMath.ts';
import { Icon } from '../../components/Icons.tsx';
import {
  copyTextSelection,
  cutTextSelection,
  handleTextPaste,
  setCellStyle,
  typeText,
} from '../../views/editor/actions.ts';
import { SongRepeatNote } from '../../views/editor/DeckSongs.tsx';
import { LockBar, SlidePic } from '../../views/editor/DeckTools.tsx';
import {
  change,
  setTextRange,
  startInlineEditing,
  stopInlineEditing,
  useEditor,
} from '../../views/editor/editorStore.ts';
import { restoreFieldSelection } from '../../views/editor/fieldSelection.ts';
import { listChoice } from '../../views/editor/ParagraphStrip.tsx';
import { updateObject } from '../../views/editor/ops.ts';
import { selectionParas } from '../../views/editor/ops/text.ts';
import { setList } from '../../views/editor/textCommands.ts';
import {
  type SetTextStyle,
  type TextFormat,
  textFormat,
  textObjectStyle,
} from '../../views/editor/textFormat.ts';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { Steps } from '../../views/editor/phone/PhoneParts.tsx';
import type { Part } from './phoneEdit.ts';
import { PhoneSheet } from './PhoneSheet.tsx';

/* The tools a tap deeper, and the check that the words fit, draw text: they load when they are first asked for. */
const TextTools = lazy(() => import('./PhoneTextTools.tsx').then((m) => ({ default: m.PhoneTextTools })));
const ColourTool = lazy(() => import('./PhoneTextTools.tsx').then((m) => ({ default: m.PhoneColour })));
const FitNote = lazy(() => import('./PhoneTextTools.tsx').then((m) => ({ default: m.PhoneFitNote })));

const CARET_BLINK_MS = 530;

type Range = { start: number; end: number };
const inside = (r: Range, length: number): Range => ({
  start: Math.min(r.start, length),
  end: Math.min(r.end, length),
});

/** The words of one text box, or of one cell of a table (design/28 §17.3, §17.5). */
export function PhoneWords({
  p,
  slide,
  part,
  closed,
  initialTap,
  onBack,
}: {
  p: Presentation;
  slide: Slide;
  part: Part;
  closed: boolean;
  initialTap?: { x: number; y: number };
  onBack: () => void;
}) {
  const locks = useLocks();
  const off = closed || !!heldBy(slide.id, locks) || locks.settling;
  const obj = slide.objects.find((x) => x.id === part.id);
  const o = useMemo<TextObject | undefined>(
    () =>
      obj?.type === 'text'
        ? obj
        : obj?.type === 'shape' && part.cell !== undefined
          ? cellTextObject(obj, part.cell)
          : undefined,
    [obj, part.cell],
  );
  const textRange = useEditor((s) => s.textRange);
  const [sheet, setSheet] = useState<'colour' | 'tools'>();
  const [caretVisible, setCaretVisible] = useState(true);
  const [cursorMod, setCursorMod] = useState<typeof import('@ordo/renderer/text/cursor.ts')>();
  const stageRef = useRef<HTMLDivElement>(null);
  const caretCanvasRef = useRef<HTMLCanvasElement>(null);
  const appliedInitialTap = useRef(false);
  const target = part.cell === undefined ? part.id : { objectId: part.id, cell: part.cell };
  const range = o ? inside(textRange, o.text.length) : { start: 0, end: 0 };
  // What the shared commands work on: these words, with what is selected in them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for these words; the page is keyed by them
  useEffect(() => {
    const n = o?.text.length ?? 0;
    startInlineEditing(part.id, { start: n, end: n }, part.cell);
    return stopInlineEditing;
  }, []);
  useEffect(() => {
    if (off || part.cell !== undefined) return;
    let alive = true;
    void import('@ordo/renderer/text/cursor.ts').then((m) => {
      if (alive) setCursorMod(m);
    });
    return () => {
      alive = false;
    };
  }, [off, part.cell]);
  // If opened by tapping directly on the slide in PhoneEditor, place the caret where the tap landed.
  useEffect(() => {
    if (appliedInitialTap.current || !initialTap || !cursorMod || !o || off || part.cell !== undefined)
      return;
    const ctx = caretCanvasRef.current?.getContext('2d');
    if (!ctx) return;
    appliedInitialTap.current = true;
    const offset = cursorMod.hitTestText(ctx, o, initialTap.x, initialTap.y);
    setTextRange({ start: offset, end: offset, caret: offset });
    const field = document.getElementById('ordo-text-editor') as HTMLTextAreaElement | null;
    if (field) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(offset, offset);
      requestAnimationFrame(() => {
        if (document.activeElement === field) field.setSelectionRange(offset, offset);
      });
      setTimeout(() => {
        if (document.activeElement === field) field.setSelectionRange(offset, offset);
      }, 60);
    }
  }, [initialTap, cursorMod, o, off, part.cell]);
  // Blink the WYSIWYG caret on the slide preview.
  // biome-ignore lint/correctness/useExhaustiveDependencies: restart blink on caret or text change
  useEffect(() => {
    if (!o || off || part.cell !== undefined) return;
    setCaretVisible(true);
    const timer = setInterval(() => setCaretVisible((v) => !v), CARET_BLINK_MS);
    return () => clearInterval(timer);
  }, [o?.id, o?.text, range.start, range.end, off, part.cell]);
  // Draw the WYSIWYG caret & selection highlight directly on the live slide preview.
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
    if (!o || !cursorMod || off || part.cell !== undefined) return;
    const scaleX = w / LOGICAL_WIDTH;
    const scaleY = h / LOGICAL_HEIGHT;
    const b = o.box;
    ctx.save();
    ctx.scale(scaleX, scaleY);
    if (b.rotation) {
      ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
      ctx.rotate((b.rotation * Math.PI) / 180);
      ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2));
    }
    cursorMod.drawTextEditingOverlay(ctx, o, {
      start: range.start,
      end: range.end,
      caret: range.end,
      showCaret: caretVisible,
    });
    ctx.restore();
  }, [o, cursorMod, range.start, range.end, caretVisible, off, part.cell]);
  if (!o) return null;
  const setStyle: SetTextStyle =
    part.cell === undefined
      ? textObjectStyle(o.id, (fn, key) => change((q) => updateObject(q, slide.id, o.id, fn), key))
      : (fn, key) => setCellStyle({ objectId: part.id, cell: part.cell }, fn, key);
  const f = textFormat({ o, range, off, setStyle, target });
  const list = listChoice(selectionParas(o, range.start, range.end).para.bullet);
  const closeSheet = () => {
    setSheet(undefined);
    // The words keep what was selected, and the keyboard comes back where it was.
    requestAnimationFrame(() => {
      document.getElementById('ordo-text-editor')?.focus({ preventScroll: true });
      restoreFieldSelection(range);
    });
  };
  const onTapStage = (e: MouseEvent<HTMLDivElement>) => {
    if (off || !cursorMod || part.cell !== undefined) return;
    const stage = stageRef.current;
    const canvas = caretCanvasRef.current;
    if (!stage || !canvas) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const slideX = ((e.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
    const slideY = ((e.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const offset = cursorMod.hitTestText(ctx, o, slideX, slideY);
    setTextRange({ start: offset, end: offset, caret: offset });
    const field = document.getElementById('ordo-text-editor') as HTMLTextAreaElement | null;
    if (field) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(offset, offset);
      requestAnimationFrame(() => {
        if (document.activeElement === field) field.setSelectionRange(offset, offset);
      });
      setTimeout(() => {
        if (document.activeElement === field) field.setSelectionRange(offset, offset);
      }, 60);
    }
  };
  return (
    <>
      <header className="ph-top">
        <button type="button" className="ghost ph-icon" aria-label="Back to the slide" onClick={onBack}>
          <Icon name="chevronLeft" size={24} />
        </button>
        <h1 className="ph-title">Words</h1>
        <Steps off={off} />
        <button type="button" className="ph-done" onClick={onBack}>
          OK
        </button>
      </header>
      <div className="ph-slide ph-words-stage" ref={stageRef} onClick={onTapStage}>
        <SlidePic slide={slide} deck={p} width={960} />
        <canvas ref={caretCanvasRef} className="ph-words-caret" aria-hidden="true" />
      </div>
      <div className="ph-words" inert={!!sheet}>
        <LockBar slideId={slide.id} />
        <SongRepeatNote p={p} slide={slide} readOnly={off} />
        <Suspense>
          <FitNote o={o} />
        </Suspense>
        <Field o={o} target={target} off={off} />
      </div>
      <Bar f={f} off={off} list={list !== 'none'} onSheet={setSheet} />
      {sheet && (
        <PhoneSheet title={sheet === 'colour' ? 'Text color' : 'Text'} onClose={closeSheet}>
          <p className="ph-scope" data-scope={f.selected ? 'selection' : 'box'}>
            {f.selected ? `For “${short(o.text.slice(range.start, range.end))}”` : 'For all of this text'}
          </p>
          <Suspense fallback={<p className="muted">Loading…</p>}>
            {sheet === 'colour' ? (
              <ColourTool f={f} onClose={closeSheet} />
            ) : (
              <TextTools
                f={f}
                o={o}
                range={range}
                slide={slide}
                draft={p}
                target={target}
                readOnly={off}
                {...(obj?.type === 'text' ? { box: obj } : {})}
              />
            )}
          </Suspense>
        </PhoneSheet>
      )}
    </>
  );
}

const short = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > 40 ? `${one.slice(0, 40)}…` : one;
};

function Field({
  o,
  target,
  off,
}: {
  o: TextObject;
  target: string | { objectId: string; cell: number };
  off: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || el.disabled) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const caretAt = (at: number | null) => {
    if (at === null) return false;
    setTextRange({ start: at, end: at, caret: at });
    restoreFieldSelection({ start: at, end: at });
    return true;
  };
  return (
    <textarea
      ref={ref}
      id="ordo-text-editor"
      aria-label="Text"
      dir="auto"
      value={o.text}
      disabled={off}
      onSelect={(e) => {
        const el = e.currentTarget;
        const caret = el.selectionDirection === 'backward' ? el.selectionStart : el.selectionEnd;
        setTextRange({ start: el.selectionStart, end: el.selectionEnd, caret });
      }}
      onChange={(e) => {
        const { value, selectionStart, selectionEnd } = e.target;
        setTextRange({ start: selectionStart, end: selectionEnd, caret: selectionEnd });
        if (!off) typeText(target, value, selectionEnd);
      }}
      onCopy={(e) => {
        const el = e.currentTarget;
        if (copyTextSelection(o, el.selectionStart, el.selectionEnd, e.clipboardData)) e.preventDefault();
      }}
      onCut={(e) => {
        const el = e.currentTarget;
        if (off) return;
        if (caretAt(cutTextSelection(o, el.selectionStart, el.selectionEnd, e.clipboardData, target)))
          e.preventDefault();
      }}
      onPaste={(e) => {
        const el = e.currentTarget;
        if (off) return;
        if (caretAt(handleTextPaste(o, el.selectionStart, el.selectionEnd, e.clipboardData, target)))
          e.preventDefault();
      }}
    />
  );
}

const NEXT = { left: 'center', center: 'right', right: 'left' } as const;

/** The common tools, over the keyboard. A press leaves the words their caret. */
function Bar({
  f,
  off,
  list,
  onSheet,
}: {
  f: TextFormat;
  off: boolean;
  list: boolean;
  onSheet: (s: 'colour' | 'tools') => void;
}) {
  const align = f.align === 'center' || f.align === 'right' ? f.align : 'left';
  const press = (label: string, run: () => void, face: ReactNode, on?: boolean | 'mixed') => (
    <button
      type="button"
      className={`ghost ph-tool${on === true ? ' on' : ''}`}
      aria-label={label}
      {...(on === undefined ? {} : { 'aria-pressed': on })}
      disabled={off}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {face}
    </button>
  );
  return (
    <div className="ph-bar" role="toolbar" aria-label="Text tools">
      {press('Bold', f.toggleBold, <b>B</b>, f.bold)}
      {press('Italic', f.toggleItalic, <i>I</i>, f.italic)}
      {press('Smaller', () => f.stepSize(-1), <span className="ph-a small">A</span>)}
      {press('Larger', () => f.stepSize(1), <span className="ph-a">A</span>)}
      {press(
        'Text color',
        () => onSheet('colour'),
        <span className="ph-colour" style={{ background: rgbaCssString(f.color) }} />,
      )}
      {press(`Alignment: ${align}`, () => f.setAlign(NEXT[align]), <AlignIcon align={align} />)}
      {press('Bullets', () => setList(list ? 'none' : 'char:•'), <Icon name="list" size={20} />, list)}
      {press('More text tools', () => onSheet('tools'), <Icon name="moreHorizontal" size={20} />)}
    </div>
  );
}
