import { cellTextObject, type Presentation, type Slide, type TextObject } from '@ordo/domain';
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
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
import { Steps } from './PhoneEditor.tsx';
import type { Part } from './phoneEdit.ts';
import { PhoneSheet } from './PhoneSheet.tsx';

/* The tools a tap deeper, and the check that the words fit, draw text: they load when they are first asked for. */
const TextTools = lazy(() => import('./PhoneTextTools.tsx').then((m) => ({ default: m.PhoneTextTools })));
const ColourTool = lazy(() => import('./PhoneTextTools.tsx').then((m) => ({ default: m.PhoneColour })));
const FitNote = lazy(() => import('./PhoneTextTools.tsx').then((m) => ({ default: m.PhoneFitNote })));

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
  onBack,
}: {
  p: Presentation;
  slide: Slide;
  part: Part;
  closed: boolean;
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
  const keys = useKeyboardUp();
  const target = part.cell === undefined ? part.id : { objectId: part.id, cell: part.cell };
  // What the shared commands work on: these words, with what is selected in them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for these words; the page is keyed by them
  useEffect(() => {
    const n = o?.text.length ?? 0;
    startInlineEditing(part.id, { start: n, end: n }, part.cell);
    return stopInlineEditing;
  }, []);
  if (!o) return null;
  const range = inside(textRange, o.text.length);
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
      {!keys && (
        <div className="ph-slide ph-small">
          <SlidePic slide={slide} deck={p} width={960} />
        </div>
      )}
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

/** Whether the keyboard is up: there is much less to see than there was. A keyboard on the table takes nothing. */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  const most = useRef({ w: 0, h: 0 });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const see = () => {
      if (Math.abs(vv.width - most.current.w) > 1) most.current = { w: vv.width, h: window.innerHeight };
      most.current.h = Math.max(most.current.h, vv.height);
      const el = document.activeElement;
      const typing = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
      setUp(typing && most.current.h - vv.height > 150);
    };
    see();
    vv.addEventListener('resize', see);
    document.addEventListener('focusin', see);
    return () => {
      vv.removeEventListener('resize', see);
      document.removeEventListener('focusin', see);
    };
  }, []);
  return up;
}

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
