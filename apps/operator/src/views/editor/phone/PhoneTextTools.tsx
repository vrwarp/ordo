import type { Presentation, Slide, TextObject } from '@ordo/domain';
import { type ReactNode, useEffect, useState } from 'react';
import { rgbaCssString } from '../../../components/colorMath.ts';
import { PaintPopover } from '../../../components/ColorPicker.tsx';
import { NumberField, Select } from '../../../components/fields.tsx';
import { FontPicker } from '../../../components/FontPicker.tsx';
import { setCellStyle, setParagraphs, setSelectionOpacity, type TextTargetArg } from '../actions.ts';
import { LinkDialog } from '../DeckDialogs.tsx';
import { change } from '../editorStore.ts';
import type { ObjectSectionContext } from '../objectSections.ts';
import { getSlide, updateObject } from '../ops.ts';
import { selectionParas } from '../ops/text.ts';
import { type ListChoice, listChoice, ParagraphStrip, paraSteps } from '../ParagraphStrip.tsx';
import { SliderField } from '../SliderField.tsx';
import { TextLookSection } from '../TextLook.tsx';
import { TextAdvancedSection, TextSpacingSection } from '../TextPanelSections.tsx';
import { setList } from '../textCommands.ts';
import { fitMessage } from '../textFit.ts';
import { HIGHLIGHTS, type TextFormat, textObjectStyle, togglePatch } from '../textFormat.ts';
import { UnifiedTypography } from '../UnifiedTypography.tsx';

/*
 * The text tools a phone keeps a tap deeper (design/28 §17.5), one chunk that loads when they are first asked for: some
 * of them draw text, which takes the preset shapes. All the computer has but Bend (question 19).
 */

/** The colour of the words. The picker lies in the sheet: over the keyboard there is no room for one that floats. */
export function PhoneColour({ f, onClose }: { f: TextFormat; onClose: () => void }) {
  return (
    <PaintPopover
      anchor={null}
      inline
      value={{ kind: 'solid', color: f.color }}
      onChange={(v) => v.kind === 'solid' && f.setColor(v.color)}
      onClose={onClose}
    />
  );
}

/** Says when the words do not fit their box, a moment after the typing stops. */
export function PhoneFitNote({ o }: { o: TextObject }) {
  const [say, setSay] = useState<string>();
  useEffect(() => {
    const t = setTimeout(() => setSay(fitMessage(o)), 300);
    return () => clearTimeout(t);
  }, [o]);
  return (
    <div role="status" data-fit-note>
      {say && <div className="banner small">{say}</div>}
    </div>
  );
}

type Toggle = 'underline' | 'strike' | 'superscript' | 'subscript';
const TOGGLES: readonly (readonly [Toggle, string, ReactNode])[] = [
  ['underline', 'Underline', <u key="u">U</u>],
  ['strike', 'Strikethrough', <s key="s">S</s>],
  ['superscript', 'Superscript', 'x²'],
  ['subscript', 'Subscript', 'x₂'],
];
const LISTS: readonly { value: ListChoice; label: string }[] = [
  { value: 'none', label: 'No list' },
  { value: 'char:•', label: '• Bullets' },
  { value: 'char:■', label: '■ Squares' },
  { value: 'char:✓', label: '✓ Checks' },
  { value: 'auto:arabicPeriod', label: '1. 2. 3.' },
  { value: 'auto:alphaLcPeriod', label: 'a. b. c.' },
  { value: 'auto:romanLcPeriod', label: 'i. ii. iii.' },
];

export function PhoneTextTools(props: {
  f: TextFormat;
  /** The words: the box's, or a cell's. */
  o: TextObject;
  range: { start: number; end: number };
  slide: Slide;
  draft: Presentation;
  target: TextTargetArg;
  readOnly: boolean;
  /** The text box itself; a table's cell has no settings of its own beyond the first part. */
  box?: TextObject;
}) {
  const { f, o, range, target, readOnly: off, box, slide } = props;
  const [linking, setLinking] = useState(false);
  const all = { start: 0, end: o.text.length };
  const words = f.selected ? range : all;
  const sel = selectionParas(o, range.start, range.end);
  const list = sel.mixed.includes('bullet') ? undefined : listChoice(sel.para.bullet);
  const lines = o.style.lineHeight ?? 1.2;
  const setLines = (v: number) =>
    typeof target === 'string'
      ? change((p) =>
          updateObject(p, slide.id, o.id, (x) =>
            x.type === 'text' ? { ...x, style: { ...x.style, lineHeight: v } } : x,
          ),
        )
      : setCellStyle(target, (s) => ({ ...s, lineHeight: v }), 'lineHeight');
  const indent = (delta: number) => {
    for (const c of paraSteps(o, range, 'level', delta)) setParagraphs(target, c.at, c.at, c.patch, 'level');
  };
  return (
    <div className="ph-tools">
      <FontPicker value={f.font} label="Font" noTag mixed={f.fontMixed} onChange={f.setFont} />
      <div className="ph-row" role="group" aria-label="Letters">
        <button
          type="button"
          className={`ph-narrow${f.italic === true ? ' on' : ''}`}
          aria-label="Italic"
          aria-pressed={f.italic}
          disabled={off}
          onClick={f.toggleItalic}
        >
          <i>I</i>
        </button>
        {TOGGLES.map(([k, name, face]) => (
          <button
            key={k}
            type="button"
            className={f.st[k] === true ? 'on' : ''}
            aria-label={name}
            aria-pressed={f.st[k]}
            disabled={off || words.start === words.end || (k !== 'underline' && !f.selected)}
            onClick={() => (k === 'underline' ? f.toggleUnderline() : f.run(togglePatch(k, o, f.st)))}
          >
            {face}
          </button>
        ))}
      </div>
      {!f.selected && (
        <p className="muted small">
          Select words first for strikethrough, raised and lowered letters, and highlight.
        </p>
      )}
      <div className="ph-row" role="group" aria-label="Highlight">
        <button type="button" disabled={off || !f.selected} onClick={() => f.run({ highlight: undefined })}>
          No highlight
        </button>
        {HIGHLIGHTS.map((h) => (
          <button
            key={h.name}
            type="button"
            className="ph-mark"
            aria-label={`Highlight ${h.name}`}
            disabled={off || !f.selected}
            style={{ background: rgbaCssString(h.color) }}
            onClick={() => f.run({ highlight: h.color })}
          />
        ))}
      </div>
      <Select
        label="List"
        value={list ?? ''}
        missing="Another list"
        options={LISTS}
        onChange={(v) => setList(v as ListChoice)}
      />
      <div className="ph-row" role="group" aria-label="Indent">
        <button type="button" disabled={off || !(sel.para.level ?? 0)} onClick={() => indent(-1)}>
          Indent less
        </button>
        <button type="button" disabled={off} onClick={() => indent(1)}>
          Indent more
        </button>
      </div>
      <NumberField label="Line spacing" value={lines} min={0.5} max={5} step={0.1} onChange={setLines} />
      <div className="ph-row">
        <button type="button" disabled={off} onClick={() => setLinking(true)}>
          Link…
        </button>
        <button type="button" disabled={off || !f.selected} onClick={f.clear}>
          Clear formatting
        </button>
      </div>
      {box && <Deepest {...props} box={box} />}
      {linking && <LinkDialog onClose={() => setLinking(false)} />}
    </div>
  );
}

/** The rare ones: the sections of the computer's panel. */
function Deepest({
  box,
  slide,
  draft,
  readOnly,
  range,
}: {
  box: TextObject;
  slide: Slide;
  draft: Presentation;
  readOnly: boolean;
  range: { start: number; end: number };
}) {
  const [open, setOpen] = useState(false);
  const set: ObjectSectionContext['set'] = (fn, key) => {
    if (!readOnly) change((p) => updateObject(p, slide.id, box.id, fn), key);
  };
  const ctx: ObjectSectionContext = {
    o: box,
    readOnly,
    liveLocked: readOnly,
    locked: false,
    userLock: undefined,
    onAir: readOnly,
    slideId: slide.id,
    slide: getSlide(draft, slide.id),
    draft,
    isLyric: false,
    themed: false,
    marks: new Set(),
    set,
  };
  return (
    <details className="ph-deep" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>All text settings</summary>
      {open && (
        <div className="col" style={{ gap: 16 }}>
          <UnifiedTypography
            o={box}
            range={range}
            readOnly={readOnly}
            setStyle={textObjectStyle(box.id, set)}
          />
          <ParagraphStrip o={box} range={range} readOnly={readOnly} />
          <TextSpacingSection {...ctx} />
          <TextLookSection {...ctx} drawn={false} />
          <SliderField
            id={box.id}
            slideId={slide.id}
            label="Opacity"
            name="Opacity"
            min={0}
            max={100}
            value={Math.round((box.opacity ?? 1) * 100)}
            sliderMin={0}
            sliderMax={100}
            step={1}
            suffix="%"
            disabled={readOnly}
            undoKey={`opacity:${box.id}`}
            write={(v, k) => setSelectionOpacity([box.id], v / 100, k)}
          />
          <TextAdvancedSection {...ctx} />
        </div>
      )}
    </details>
  );
}
