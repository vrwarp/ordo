import {
  type SlideObject,
  type TextObject,
  type TextStyle,
  textOverflowLabel,
  textOverflowOf,
} from '@ordo/domain';
import { AlignIcon } from '../../components/AlignIcons.tsx';
import { ColorPill } from '../../components/ColorPicker.tsx';
import { FontPicker } from '../../components/FontPicker.tsx';
import { Icon } from '../../components/Icons.tsx';
import { Menu, type MenuItem } from '../../components/Menu.tsx';
import { setTextOverflow, type TextTargetArg } from './actions.ts';
import { BarGroup } from './BarGroup.tsx';
import { useEditorOptions } from './editorTools.ts';
import { SizeField } from './formatControls.tsx';
import { fitMessage } from './textFit.ts';
import { type SetTextStyle, textFormat, togglePatch } from './textFormat.ts';
import { applyLook, CARD_OUTLINE, CARD_SHADOW, LOOK_FIELDS, lookActive } from './textLooks.ts';
import { HighlightPill, ScopePill } from './UnifiedTypography.tsx';

/*
 * The floating bar's text controls (FloatingContextBar.tsx's text bar, and the table bar on a table's cell,
 * design/15 "Table editing"): scope, font, size, bold, italic, underline, caps and superscript, colour, highlight,
 * alignment and the contrast menu, on a text box or on a table cell's text view. The controls stay where they are
 * when characters are selected; what the scope has nothing of is off. A cell (`cell`) has no caps of its own, no
 * contrast and no shrink-to-fit: a cell style holds none of them (domain `cellStyleOf`).
 */

/** `setStyle` for a text object through the bar's `setObj` (the undo key `style:<id>:<field>`). */
export function textObjectStyle(
  id: string,
  setObj: (fn: (x: SlideObject) => SlideObject, key?: string, overridePath?: string | string[]) => void,
): SetTextStyle {
  return (fn, key, overridePath) =>
    setObj((x) => (x.type === 'text' ? { ...x, style: fn(x.style) } : x), `style:${id}:${key}`, overridePath);
}

const ALIGN_NAME = {
  left: 'left',
  center: 'center',
  right: 'right',
  justify: 'justified',
  distribute: 'justified',
} as const;

const ALIGN_WORD = { left: 'Left', center: 'Center', right: 'Right' } as const;

export function TextFloatingControls({
  o,
  range,
  off,
  setStyle,
  target = o.id,
  cell = false,
  scope = cell ? 'Whole cell' : undefined,
  bare = false,
  look,
  tailActions,
}: {
  /** The text box, or a table cell's text view. */
  o: TextObject;
  range: { start: number; end: number };
  off: boolean;
  setStyle: SetTextStyle;
  /** What a selection's format goes to: the text box (its id), or a table's cell. */
  target?: TextTargetArg;
  /** A table cell: no caps of its own, contrast or shrink-to-fit (a cell style holds none of them). */
  cell?: boolean;
  /**
   * What is formatted when no characters are selected ("Row 1, column 2"): the scope pill of a panel. Over the slide the
   * selection itself shows it, and only a screen reader is told.
   */
  scope?: string;
  /**
   * In a panel (the Table section), not over the slide: a plain row, 44 px controls under a finger, and no alignment
   * button (the section has the alignment bars).
   */
  bare?: boolean;
  /** Over the slide, after Contrast: the actions of how the text looks (Bend). */
  look?: React.ReactNode;
  tailActions?: React.ReactNode;
}) {
  const s = o.style;
  const f = textFormat({ o, range, off, setStyle, target });
  const { st, selected } = f;
  // ed1 EO-8 (TEXT_EFFECTS_MENU_ON): the looks are in the bar's Effects menu; no contrast menu here.
  const textFx = useEditorOptions().textEffectsMenu;

  // No fit message on a cell: a table made in ordo grows its rows with their text, and an imported table's
  // fixed rows get back what every change leaves their text short of more (tableFit.ts: an edit, a column
  // op, a shorter box). The few px some imported cells start over their row are LibreOffice's layout as the
  // drawer's faces measure it (design/27 §15), nothing a volunteer could fix from this bar.
  const overflowMsg = cell ? undefined : fitMessage(o);

  const toggle = (
    label: string,
    face: React.ReactNode,
    pressed: boolean | 'mixed',
    onPress: () => void,
    why?: string,
  ) => (
    <button
      type="button"
      className={`small ghost ed-fbar-icon${pressed === true ? ' on' : ''}`}
      disabled={off || !!why}
      aria-label={label}
      aria-pressed={pressed}
      title={why ? `${label}: ${why}` : label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
    >
      {face}
    </button>
  );
  const charsOnly = selected ? undefined : 'select some characters first';

  const font = (
    <div className="ed-fbar-font">
      <FontPicker value={f.font} compact label="Font" mixed={f.fontMixed} onChange={f.setFont} />
    </div>
  );
  const size = <SizeField compact size={f.size} disabled={off} onSize={f.setSize} onStep={f.stepSize} />;
  const biu = (
    <>
      {toggle('Bold', <b>B</b>, f.bold, f.toggleBold)}
      {toggle('Italic', <i>I</i>, f.italic, f.toggleItalic)}
      {toggle('Underline', <u>U</u>, f.underline, f.toggleUnderline)}
    </>
  );

  if (bare)
    return (
      <div className="ed-cell-format">
        <div className="row wrap" style={{ gap: 6 }}>
          <ScopePill selected={selected} box={scope} />
          {font}
          {size}
          {biu}
          {toggle('All caps', 'AA', f.caps, f.toggleCaps, cell ? charsOnly : undefined)}
          {toggle(
            'Superscript',
            'x²',
            selected && st.superscript,
            () => f.run(togglePatch('superscript', o, st)),
            charsOnly,
          )}
          <button
            type="button"
            className="small ghost ed-fbar-icon"
            disabled={off || !selected}
            aria-label="Clear formatting"
            title={charsOnly ? `Clear formatting: ${charsOnly}` : 'Clear formatting'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={f.clear}
          >
            <Icon name="eraser" />
          </button>
          <ColorPill
            value={f.color}
            disabled={off}
            compact
            swatchOnly
            ariaLabel="Text color"
            onChange={f.setColor}
          />
          <HighlightPill f={f} off={off} swatchOnly />
          {tailActions}
        </div>
      </div>
    );

  /** One of the formats characters have and a box has not: on or off in the menu. */
  const charFormat = (t: 'strike' | 'superscript' | 'subscript', label: string): MenuItem => ({
    label,
    checked: selected && st[t] === true,
    toggle: true,
    disabled: !selected,
    onSelect: () => f.run(togglePatch(t, o, st)),
  });
  const caps: MenuItem = {
    label: 'All caps',
    checked: f.caps === true,
    toggle: true,
    disabled: cell && !selected,
    onSelect: f.toggleCaps,
  };
  const chars: MenuItem[] = [
    // A cell has no caps of its own, only its characters have.
    ...(cell ? [caps] : []),
    charFormat('strike', 'Strikethrough'),
    charFormat('superscript', 'Superscript'),
    charFormat('subscript', 'Subscript'),
    { label: 'Clear formatting', disabled: !selected, onSelect: f.clear },
  ];

  return (
    <div className="ed-floating-stack">
      <div className="ed-floating-inner">
        <span className="sr-only" aria-live="polite">
          {selected ? 'Selected characters' : (scope ?? 'Whole box')}
        </span>
        <BarGroup>
          {font}
          {size}
        </BarGroup>
        <BarGroup>
          {biu}
          <Menu
            label="More text formats"
            face="Aa"
            on={f.caps === true || (selected && [st.strike, st.superscript, st.subscript].includes(true))}
            disabled={off}
            items={[
              ...(cell ? [] : [caps]),
              ...chars.map((it, i) =>
                i ? it : { ...it, heading: selected ? 'Selected characters' : 'Select characters first' },
              ),
            ]}
          />
        </BarGroup>
        <BarGroup>
          <ColorPill
            value={f.color}
            disabled={off}
            ariaLabel="Text color"
            face={{ sign: 'A' }}
            onChange={f.setColor}
          />
          <HighlightPill f={f} off={off} face={<Icon name="highlighter" />} />
          <Menu
            label="Align text"
            face={<AlignIcon align={f.align ?? s.align} />}
            title={`Align text: ${f.align ? ALIGN_NAME[f.align] : 'mixed'}`}
            disabled={off}
            items={(['left', 'center', 'right'] as const).map((a) => ({
              label: (
                <>
                  <AlignIcon align={a} /> {ALIGN_WORD[a]}
                </>
              ),
              name: ALIGN_WORD[a],
              checked: f.align === a,
              onSelect: () => f.setAlign(a),
            }))}
          />
        </BarGroup>
        {!cell && (
          <BarGroup>
            {!textFx && (
              <Menu
                label="Contrast"
                title="Make the text stand out from what is behind it"
                disabled={off}
                items={CONTRAST_CHOICES.map(([mode, label]) => ({
                  label,
                  checked: contrastOf(s) === mode,
                  onSelect: () => {
                    if (off) return;
                    const choice = contrastChoice(s, mode);
                    setStyle(() => choice.style, 'contrast', choice.overrides);
                  },
                }))}
              />
            )}
            {look}
          </BarGroup>
        )}
        {tailActions}
      </div>
      {overflowMsg && (
        <div className="ed-floating-overflow" role="status">
          <span className="small">{overflowMsg}</span>
          {textOverflowOf(s) === 'show' && (
            <button
              type="button"
              className="small"
              disabled={off}
              style={{ whiteSpace: 'nowrap', fontWeight: 600 }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => !off && setTextOverflow([o.id], 'shrink')}
            >
              {textOverflowLabel('shrink')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export type ContrastMode = 'clean' | 'shadow' | 'outline' | 'both';

/** The contrast choices, as the bar and the right-click menu offer them (the first four looks of textLooks.ts). */
export const CONTRAST_CHOICES: readonly [ContrastMode, string][] = [
  ['clean', 'Clean'],
  ['shadow', 'Soft shadow'],
  ['outline', 'Outline'],
  ['both', 'Outline + shadow'],
];

/** The choice `s` shows, or undefined: "Clean" only when no glow, box or gradient is left either. */
export function contrastOf(s: TextStyle): ContrastMode | undefined {
  if (s.outline) return s.shadow ? 'both' : 'outline';
  if (s.shadow) return 'shadow';
  return lookActive(s, 'clean') ? 'clean' : undefined;
}

/**
 * A contrast choice on box style `s`: the style it sets, and the theme overrides it marks on a themed lyric box.
 * "Clean" is the look "Clean" of the Style tiles; the others set the outline and the shadow, both marked, so the
 * next theme keeps the choice whole (marking only `style.outline` let a theme change drop a 'Soft shadow').
 */
export function contrastChoice(s: TextStyle, mode: ContrastMode): { style: TextStyle; overrides: string[] } {
  const marks = ['style.outline', 'style.shadow'];
  if (mode === 'clean') {
    const more = LOOK_FIELDS.filter((k) => s[k] !== undefined && k !== 'color').map((k) => `style.${k}`);
    return { style: applyLook(s, 'clean'), overrides: [...new Set([...marks, ...more])] };
  }
  const style: TextStyle = {
    ...s,
    outline: mode === 'shadow' ? undefined : CARD_OUTLINE,
    shadow: mode === 'outline' ? undefined : CARD_SHADOW,
  };
  return { style, overrides: marks };
}
