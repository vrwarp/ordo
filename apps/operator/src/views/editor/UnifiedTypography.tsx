import type { TextObject, TextStyle } from '@ordo/domain';
import { type ReactNode, useEffect, useRef } from 'react';
import { AlignIcon, VAlignIcon } from '../../components/AlignIcons.tsx';
import { ColorPill, PaintPill } from '../../components/ColorPicker.tsx';
import { Select } from '../../components/fields.tsx';
import { useFieldTag } from '../../components/fieldTag.ts';
import { FontPicker, FontTagLine } from '../../components/FontPicker.tsx';
import { fontWeightOptions } from '../../components/fontWeights.ts';
import { OverrideMark } from '../../components/OverrideMark.tsx';
import { formatSelection } from './actions.ts';
import { composing } from './editorKeys.ts';
import { useEditorOptions } from './editorTools.ts';
import { MixedNumber, SizeField, Toggle, textField } from './formatControls.tsx';
import { LangField } from './LangField.tsx';
import { selectionStyle, type TextRange } from './ops/text.ts';
import {
  barState,
  HIGHLIGHTS,
  type SetTextStyle,
  shortcutOf,
  type TextFormat,
  textFormat,
  togglePatch,
  valuePatch,
} from './textFormat.ts';

/** Why a control that only works on characters is off. */
const SELECT_FIRST = 'Select some characters first';

const CAPS = [
  { value: 'none', label: 'None' },
  { value: 'all', label: 'All caps' },
  { value: 'small', label: 'Small caps' },
];

/**
 * The Object panel's typography, scope aware (textFormat.ts): the whole box, or the characters selected on the
 * canvas or in `#ordo-text-editor`. The controls stay where they are when the scope changes; those that only work on
 * characters (strikethrough, superscript, highlight, Clear formatting, More) are off for the whole box.
 */
export function UnifiedTypography(props: {
  o: TextObject;
  range: TextRange;
  readOnly: boolean;
  marks?: ReadonlySet<string>;
  setStyle: SetTextStyle;
}) {
  const { o, marks } = props;
  const off = props.readOnly || !!o.locked;
  const f = textFormat({ o, range: props.range, off, setStyle: props.setStyle });
  const { s, st, selected } = f;

  // Ctrl+B / Ctrl+I / Ctrl+U in `#ordo-text-editor` format its selection.
  const latest = useRef({ o, off });
  latest.current = { o, off };
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-attached per object
  useEffect(() => {
    const el = textField();
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (composing(e)) return;
      const t = shortcutOf(e);
      if (!t) return;
      e.preventDefault();
      const cur = latest.current;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (cur.off || start === end) return;
      const state = barState(cur.o, selectionStyle(cur.o, start, end));
      formatSelection(cur.o.id, start, end, togglePatch(t, cur.o, state));
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [o.id]);

  // ed1 EO-2: inside the options panel each control names what it writes (the box's style, or the selection's runs).
  const tag = useFieldTag();
  // ed1 EO-2b cut 5: inside the options panel the colour is a swatch (hex and alpha in its popover).
  const inPanel = tag('') !== undefined;
  const at = (box: string, run: string) => tag(selected ? run : box);
  // ed1 EO-7: there the panel's own Letter spacing and Language set the selection too.
  const elsewhere = useEditorOptions().fixes && inPanel;

  /** The theme-override dot of a control that sets `keys` of the box. */
  const mark = (...keys: (keyof TextStyle)[]) =>
    !selected && keys.some((k) => marks?.has(`style.${k}`)) ? <OverrideMark /> : null;
  const runTitle = (name: string) => (selected ? name : `${name}: ${SELECT_FIRST.toLowerCase()}`);

  const clear = (
    <button
      type="button"
      className="small ghost"
      disabled={!selected}
      title={selected ? 'The selected characters take the box’s style again' : SELECT_FIRST}
      data-action={tag('clear-formatting')}
      onMouseDown={(e) => e.preventDefault()}
      onClick={f.clear}
    >
      Clear formatting
    </button>
  );
  const runToggles = (
    [
      ['strike', 'Strikethrough', <s key="s">S</s>],
      ['superscript', 'Superscript', 'x²'],
      ['subscript', 'Subscript', 'x₂'],
    ] as const
  ).map(([k, name, face]) => (
    <Toggle
      key={k}
      label={name}
      title={runTitle(name)}
      field={tag(`runs.${k}`)}
      pressed={selected && st[k]}
      disabled={!selected}
      onPress={() => f.run(togglePatch(k, o, st))}
    >
      {face}
    </Toggle>
  ));
  const weight = (
    <div className="prop-line" data-field={at('style.fontWeight', 'runs.weight')}>
      <span className="prop-line-label">Font weight</span>
      <Select
        ariaLabel="Font weight"
        value={f.weight === undefined ? '' : String(f.weight)}
        options={fontWeightOptions(f.weight)}
        disabled={off}
        onChange={(w) => w && f.setWeight(Number(w))}
      />
    </div>
  );

  return (
    <fieldset
      disabled={off}
      className="col ed-unified-typo"
      role="toolbar"
      aria-label="Typography"
      style={{ gap: 10, border: 0, margin: 0, padding: 0, minWidth: 0 }}
    >
      <div className="row wrap" style={{ gap: 6 }}>
        <h4 style={{ flex: '1 0 auto' }}>Typography</h4>
        <ScopePill selected={selected} />
        {!inPanel && clear}
      </div>

      <div className="row" style={{ gap: 6 }}>
        <div style={{ flex: 1, minWidth: 0 }} data-field={at('style.fontFamily', 'runs.font')}>
          <FontPicker value={f.font} label="Font" noTag mixed={f.fontMixed} onChange={f.setFont} />
        </div>
        {mark('fontFamily', 'fontSizePx')}
        <SizeField
          size={f.size}
          onSize={f.setSize}
          onStep={f.stepSize}
          field={at('style.fontSizePx', 'runs.sizePx')}
        />
      </div>
      {!f.fontMixed && <FontTagLine family={f.font} />}

      <div className="row wrap" style={{ gap: 4 }}>
        <Toggle label="Bold" field={at('style.bold', 'runs.bold')} pressed={f.bold} onPress={f.toggleBold}>
          <b>B</b>
        </Toggle>
        <Toggle
          label="Italic"
          field={at('style.fontStyle', 'runs.italic')}
          pressed={f.italic}
          onPress={f.toggleItalic}
        >
          <i>I</i>
        </Toggle>
        <Toggle
          label="Underline"
          field={at('style.underline', 'runs.underline')}
          pressed={f.underline}
          onPress={f.toggleUnderline}
        >
          <u>U</u>
        </Toggle>
        <Toggle
          label="All caps"
          field={at('style.transform', 'runs.caps')}
          pressed={f.caps}
          onPress={f.toggleCaps}
        >
          AA
        </Toggle>
        {!inPanel && runToggles}
        {mark('fontWeight', 'fontStyle', 'underline', 'transform')}
      </div>

      {!inPanel && weight}

      <div className="prop-line" data-field={at('style.color', 'runs.color')}>
        <span className="prop-line-label">
          Text color
          {mark('color')}
        </span>
        <ColorPill
          value={f.color}
          disabled={off}
          ariaLabel="Text color"
          swatchOnly={inPanel}
          onChange={f.setColor}
        />
      </div>

      <div
        className="prop-line"
        title={selected ? undefined : SELECT_FIRST}
        data-field={tag('runs.highlight')}
      >
        <span className="prop-line-label">Highlight</span>
        <HighlightPill f={f} off={off} swatchOnly={inPanel} />
      </div>

      <div className="row" style={{ gap: 8 }}>
        <div
          className="segmented-bar grow"
          role="group"
          aria-label="Horizontal alignment"
          data-field={tag('style.align')}
        >
          {(['left', 'center', 'right'] as const).map((a) => (
            <button
              key={a}
              type="button"
              className={f.align === a ? 'active' : ''}
              aria-pressed={f.align === a}
              aria-label={`Align ${a}`}
              title={`Align ${a}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => f.setAlign(a)}
            >
              <AlignIcon align={a} />
            </button>
          ))}
        </div>
        <div
          className="segmented-bar grow"
          role="group"
          aria-label="Vertical alignment"
          data-field={tag('style.valign')}
        >
          {(['top', 'middle', 'bottom'] as const).map((v) => (
            <button
              key={v}
              type="button"
              className={s.valign === v ? 'active' : ''}
              aria-pressed={s.valign === v}
              aria-label={`Vertical align ${v}`}
              title={`Vertical align ${v}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => f.box('valign', v)}
            >
              <VAlignIcon valign={v} />
            </button>
          ))}
        </div>
        {mark('align', 'justify', 'valign')}
      </div>

      <details className="ed-collapsible">
        {/* The options panel keeps the rarer ones folded (ed1 EO-2b's Look cuts, test/lookCuts.test.ts). */}
        <summary>{inPanel ? 'More text formatting' : 'More for selected characters'}</summary>
        {inPanel && (
          <div className="col" style={{ gap: 8, paddingTop: 8 }}>
            {weight}
            <div className="row wrap" style={{ gap: 4 }}>
              {runToggles}
              {clear}
            </div>
          </div>
        )}
        <fieldset
          disabled={!selected}
          className="col"
          title={selected ? undefined : SELECT_FIRST}
          style={{ gap: 6, border: 0, margin: 0, padding: '8px 0 0', minWidth: 0 }}
        >
          <div className="row wrap" style={{ gap: 6, alignItems: 'flex-end' }}>
            <Select
              label="Caps"
              field={tag('runs.capsKind')}
              value={selected ? st.caps : 'none'}
              missing="Mixed"
              options={CAPS}
              onChange={(v) => f.run(valuePatch.caps(o, v as 'none'), false)}
            />
            {!elsewhere && (
              <MixedNumber
                label="Letter spacing"
                field={tag('runs.letterSpacing')}
                value={selected ? st.letterSpacing : s.letterSpacing}
                step={0.5}
                min={-1000}
                max={1000}
                suffix="px"
                commit="blur"
                onChange={(v) => f.run(valuePatch.letterSpacing(o, v), false)}
              />
            )}
            <Toggle
              label="Outline"
              field={tag('runs.outline')}
              pressed={selected && st.outline}
              onPress={() => f.run(valuePatch.outline(o, st.outline !== true))}
            >
              Outline
            </Toggle>
            <Toggle
              label="Shadow"
              field={tag('runs.shadow')}
              pressed={selected && st.shadow}
              onPress={() => f.run(valuePatch.shadow(o, st.shadow !== true))}
            >
              Shadow
            </Toggle>
          </div>
          {!elsewhere && (
            <div data-field={tag('runs.lang')}>
              <LangField
                value={selected ? st.lang : (s.lang ?? '')}
                onChange={(lang) => f.run(valuePatch.lang(o, lang), false)}
              />
            </div>
          )}
        </fieldset>
      </details>
    </fieldset>
  );
}

/** What the text controls work on now. */
export function ScopePill({ selected, box = 'Whole box' }: { selected: boolean; box?: string }) {
  return (
    <span
      className={`ed-scope-pill text-scope${selected ? ' selection' : ''}`}
      // As wide as either word: the buttons after the pill stay put.
      style={{ minWidth: `${Math.max(9, box.length) + 2}ch` }}
      aria-live="polite"
    >
      {selected ? 'Selection' : box}
    </span>
  );
}

/** The highlight of the selected characters: none, or a marker's colour. */
export function HighlightPill({
  f,
  off,
  swatchOnly,
  face,
}: {
  f: TextFormat;
  off: boolean;
  swatchOnly?: boolean;
  /** In the floating bar (`PaintFace`). */
  face?: ReactNode;
}) {
  const { highlight } = f.st;
  return (
    <PaintPill
      value={
        f.selected && typeof highlight === 'object' ? { kind: 'solid', color: highlight } : { kind: 'none' }
      }
      modes={['none', 'solid']}
      alpha={false}
      swatches={HIGHLIGHTS}
      defaultSolid={HIGHLIGHTS[0]!.color}
      disabled={off || !f.selected}
      ariaLabel="Highlight color"
      compact
      swatchOnly={swatchOnly}
      face={face ? { sign: face, why: f.selected ? undefined : SELECT_FIRST.toLowerCase() } : undefined}
      onChange={(next) => f.run(valuePatch.highlight(next.kind === 'solid' ? next.color : undefined), false)}
    />
  );
}
