/**
 * 'Text overflow' (domain textOverflow.ts): what the choice reads and writes, the control in the text box options,
 * and what the editor's other operations leave of it.
 */
import {
  DEFAULT_THEME,
  type Presentation,
  type SlideObject,
  TEXT_OVERFLOW_OPTIONS,
  type TextObject,
  type TextOverflow,
  type TextStyle,
  textOverflowLabel,
  textOverflowOf,
  withTextOverflow,
} from '@ordo/domain';
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TextStyleEditor } from '../src/components/TextStyleEditor.tsx';
import * as actions from '../src/views/editor/actions.ts';
import { openPresentation, selectSlide, undo, useEditor } from '../src/views/editor/editorStore.ts';
import { Radios } from '../src/components/Radios.tsx';
import { GroupNoteView } from '../src/views/editor/GroupPanel.tsx';
import { applyTheme, getSlide } from '../src/views/editor/ops.ts';

type Fields = Pick<TextStyle, 'autofit' | 'overflow'>;
const base: TextStyle = DEFAULT_THEME.textBoxDefaults;
const fitScale = { font: 0.8, spacing: 1 };
const styled = (s: Partial<TextStyle>): TextStyle => ({ ...base, ...s });
const fieldsOf = (s: TextStyle) => {
  const { autofit, overflow } = s;
  return {
    ...('autofit' in s ? { autofit } : {}),
    ...('overflow' in s ? { overflow } : {}),
  };
};

/** Every combination that can be stored, and the option it shows. */
const STORED: [Fields, TextOverflow][] = [
  [{}, 'show'],
  [{ autofit: 'none' }, 'show'],
  [{ overflow: 'visible' }, 'show'],
  [{ autofit: 'none', overflow: 'visible' }, 'show'],
  [{ overflow: 'clip' }, 'clip'],
  [{ autofit: 'none', overflow: 'clip' }, 'clip'],
  [{ autofit: 'shrink' }, 'shrink'],
  [{ autofit: 'shrink', overflow: 'visible' }, 'shrink'],
  [{ autofit: 'shrink', overflow: 'clip' }, 'shrink'],
];
const WRITTEN: Record<TextOverflow, Fields> = {
  show: {},
  shrink: { autofit: 'shrink' },
  clip: { overflow: 'clip' },
};

describe('the choice', () => {
  it('has exactly these options, in this order', () => {
    expect(TEXT_OVERFLOW_OPTIONS.map((o) => o.label)).toEqual([
      'Show all text',
      'Shrink to fit',
      'Clip to box',
    ]);
    expect(textOverflowLabel('clip')).toBe('Clip to box');
  });

  describe.each(STORED)('stored as %j', (stored, shown) => {
    const s = styled({ ...stored, fitScale });
    it(`shows ${shown}, and picking that again writes nothing`, () => {
      expect(textOverflowOf(s)).toBe(shown);
      expect(withTextOverflow(s, shown)).toBe(s);
    });
    it.each(TEXT_OVERFLOW_OPTIONS.map((o) => o.value).filter((v) => v !== shown))('to %s', (v) => {
      const next = withTextOverflow(s, v);
      expect(fieldsOf(next)).toEqual(WRITTEN[v]);
      expect(textOverflowOf(next)).toBe(v);
      // Nothing else moves; the stored fit stays, as it did under the switch this replaces.
      expect(next).toEqual({ ...base, fitScale, ...WRITTEN[v] });
    });
  });
});

// ---- the control ---------------------------------------------------------------------------------------

type Props = Parameters<typeof TextStyleEditor>[0];
const editor = (p: Partial<Props>) =>
  createElement(TextStyleEditor, { value: base, onChange: vi.fn(), box: true, ...p });
const html = (p: Partial<Props>) => renderToStaticMarkup(editor(p));
/** Each option with whether it is checked. */
const options = (h: string) =>
  [...h.matchAll(/<button[^>]*role="radio"[^>]*aria-checked="(true|false)"[^>]*>([^<]*)</g)].map((m) => [
    m[2],
    m[1] === 'true',
  ]);

/** The elements TextStyleEditor renders itself (its components stay unrendered), for calling their handlers. */
function elements(p: Partial<Props>): ReactElement<Record<string, unknown>>[] {
  const out: ReactElement<Record<string, unknown>>[] = [];
  const walk = (n: ReactNode) =>
    Children.forEach(n, (c) => {
      if (!isValidElement<{ children?: ReactNode }>(c)) return;
      out.push(c as ReactElement<Record<string, unknown>>);
      walk(c.props.children);
    });
  walk(TextStyleEditor({ value: base, onChange: vi.fn(), box: true, ...p }));
  return out;
}
const pick = (p: Partial<Props>, v: TextOverflow) =>
  (elements(p).find((e) => e.type === Radios)!.props.onChange as (v: TextOverflow) => void)(v);

describe('the control in the text box options', () => {
  it.each(STORED)('%j', (stored, shown) => {
    const h = html({ value: styled(stored) });
    expect(h.match(/role="radiogroup" aria-label="Text overflow"/g)).toHaveLength(1);
    expect(options(h)).toEqual(TEXT_OVERFLOW_OPTIONS.map((o) => [o.label, o.value === shown]));
    // One tab stop, and 'Re-fit text' with the option it belongs to.
    expect(h.match(/role="radio"[^>]*tabindex="0"/gi)).toHaveLength(1);
    expect(h.includes('Re-fit text')).toBe(shown === 'shrink');
  });

  it('a pick names both fields; the option shown already says nothing', () => {
    const onChange = vi.fn();
    const both = styled({ autofit: 'shrink', overflow: 'clip' });
    pick({ value: both, onChange }, 'shrink');
    expect(onChange).not.toHaveBeenCalled();
    pick({ value: both, onChange }, 'clip');
    expect(onChange).toHaveBeenCalledWith(styled({ overflow: 'clip' }), 'autofit', ['overflow']);
  });

  it('several boxes: what they share, else none checked until one is picked', () => {
    const clip = styled({ overflow: 'clip' });
    const shrink = styled({ autofit: 'shrink', fitScale });
    const checked = (selected: TextStyle[]) =>
      options(html({ value: selected[0]!, selected })).filter(([, on]) => on);
    expect(checked([clip, clip])).toEqual([['Clip to box', true]]);
    expect(checked([shrink, clip])).toEqual([]);
    expect(html({ value: shrink, selected: [shrink, clip] })).not.toContain('Re-fit text');
    expect(html({ value: shrink, selected: [shrink, shrink] })).toContain('Kept at their sizes');
    const onOverflow = vi.fn();
    pick({ value: shrink, selected: [shrink, clip], onOverflow }, 'shrink');
    expect(onOverflow).toHaveBeenCalledWith('shrink');
  });

  it.each([true, false])('Wrap lines (%s) leaves the choice alone, whatever is stored', (on) => {
    for (const [stored] of STORED) {
      const onChange = vi.fn();
      const value = styled({ ...stored, fitScale, ...(on ? { wrap: false } : {}) });
      const wrap = elements({ value, onChange }).find(
        (e) => e.props.label && renderToStaticMarkup(e.props.label as ReactElement).includes('Wrap lines'),
      )!;
      (wrap.props.onChange as (on: boolean) => void)(on);
      const [next, key] = onChange.mock.calls[0]!;
      expect(key).toBe('wrap');
      expect(fieldsOf(next)).toEqual(stored);
      expect(next.fitScale).toEqual(fitScale);
      expect(next.wrap).toBe(on ? undefined : false);
    }
  });
});

it('the note on a selection says what the choice goes to', () => {
  const text = (id: string): TextObject => ({
    id,
    type: 'text',
    box: { x: 0, y: 0, w: 9, h: 9, rotation: 0 },
    text: id,
    style: base,
    opacity: 1,
  });
  const note = (selected: SlideObject[]) =>
    renderToStaticMarkup(
      createElement(GroupNoteView, {
        primary: selected[0]!,
        selected,
        group: [selected[0]!],
        readOnly: false,
        onSelectOne: vi.fn(),
        onSelectGroup: vi.fn(),
        onUngroup: vi.fn(),
      }),
    );
  expect(note([text('a'), text('b')])).toContain('Text overflow sets every selected text box.');
  expect(note([text('a'), { ...text('b'), locked: true }])).not.toContain('Text overflow');
});

// ---- the actions ---------------------------------------------------------------------------------------

describe('on a presentation', () => {
  const obj = (id: string, s: Partial<TextStyle>, extra: Partial<TextObject> = {}): TextObject => ({
    id,
    type: 'text',
    box: { x: 0, y: 0, w: 400, h: 200, rotation: 0 },
    text: `Words of ${id}`,
    style: styled(s),
    opacity: 1,
    ...extra,
  });
  const both = { autofit: 'shrink', overflow: 'clip', fitScale } as const;
  const deck: Presentation = {
    id: 'p',
    rev: 1,
    title: 'T',
    kind: 'song',
    themeId: DEFAULT_THEME.id,
    meta: { tags: [] },
    sections: [
      {
        id: 'sec',
        label: 'Verse',
        short: 'V',
        slides: [
          {
            id: 's1',
            lyricObjectId: 'a',
            objects: [obj('a', both), obj('b', { overflow: 'clip' }), obj('c', {}, { locked: true })],
          },
        ],
      },
    ],
    arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
    archived: false,
  };
  const slide = () => getSlide(useEditor.getState().draft!, 's1')!;
  const styleOf = (id: string) => (slide().objects.find((o) => o.id === id) as TextObject).style;
  beforeEach(() => {
    useEditor.setState({ liveLocked: false });
    openPresentation(deck);
    selectSlide('s1');
  });

  it('a pick goes to every box but a locked one, is one undo step, and is a theme override on the lyric box', () => {
    actions.setTextOverflow(['a', 'b', 'c'], 'show');
    expect([styleOf('a'), styleOf('b')].map(fieldsOf)).toEqual([{}, {}]);
    expect(styleOf('a').fitScale).toEqual(fitScale);
    expect(slide().overrides).toEqual(['style.autofit', 'style.overflow']);
    undo();
    expect(slide()).toEqual(deck.sections[0]!.slides[0]);
    expect(useEditor.getState().canUndo).toBe(false);
    actions.setTextOverflow(['c'], 'clip');
    expect(useEditor.getState().dirty).toBe(false);
  });

  it('two picks in a row are two undo steps', () => {
    actions.setTextOverflow(['b'], 'show');
    actions.setTextOverflow(['b'], 'shrink');
    undo();
    expect(fieldsOf(styleOf('b'))).toEqual({});
    undo();
    expect(fieldsOf(styleOf('b'))).toEqual({ overflow: 'clip' });
  });

  it('writes nothing for the choice shown, nor under the live lock', () => {
    const before = useEditor.getState().draft;
    actions.setTextOverflow(['a'], 'shrink');
    useEditor.setState({ liveLocked: true });
    actions.setTextOverflow(['a', 'b'], 'show');
    actions.refit('a');
    expect(useEditor.getState().draft).toBe(before);
  });

  it("'Re-fit text' and typing keep a clip stored beside the shrink", () => {
    actions.refit('a', 'b');
    expect(styleOf('a').fitScale).toBeUndefined();
    actions.typeText('a', 'Other words');
    expect(fieldsOf(styleOf('a'))).toEqual({ autofit: 'shrink', overflow: 'clip' });
    expect(fieldsOf(styleOf('b'))).toEqual({ overflow: 'clip' });
  });

  it('a theme leaves the choice alone', () => {
    const themed = getSlide(applyTheme(deck, DEFAULT_THEME), 's1')!.objects[0] as TextObject;
    expect(fieldsOf(themed.style)).toEqual({ autofit: 'shrink', overflow: 'clip' });
    // One that has a choice of its own (made outside the app) does not undo a volunteer's.
    actions.setTextOverflow(['a'], 'clip');
    const theme = { ...DEFAULT_THEME, text: { ...DEFAULT_THEME.text, autofit: 'shrink' as const } };
    const kept = getSlide(applyTheme(useEditor.getState().draft!, theme), 's1')!.objects[0] as TextObject;
    expect(fieldsOf(kept.style)).toEqual({ overflow: 'clip' });
  });
});
