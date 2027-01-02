import {
  DEFAULT_THEME,
  dressedDeck,
  dressedSlide,
  EVERY_LAYOUT,
  type Presentation,
  safeLink,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { wordsOf } from '../src/spelling/spelling.ts';
import { listKey, startedList } from '../src/views/editor/autoList.ts';
import { removeBullets, setParagraphs } from '../src/views/editor/actions.ts';
import { titleWidth } from '../src/views/editor/DecksHeader.tsx';
import {
  openPresentation,
  paragraphRange,
  selectObject,
  setTextRange,
  startInlineEditing,
  stopInlineEditing,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { emptyPlaceholder } from '../src/views/editor/ops/clipboard.ts';
import { withoutBullets } from '../src/views/editor/ops/text.ts';
import { textFormat } from '../src/views/editor/textFormat.ts';
import { newText } from '../src/views/editor/ops.ts';
import { addLayoutSlide, followLayouts, setNumbers, updateLayout } from '../src/views/editor/ops/layouts.ts';
import { moveSlides, pickedSlides, pickSlide, useSlidePicks } from '../src/views/editor/slidePicks.ts';
import { painted } from '../src/views/editor/textCommands.ts';

const text = (words: string, more: Partial<TextObject> = {}): TextObject => ({
  id: 't',
  type: 'text',
  text: words,
  box: { x: 100, y: 100, w: 800, h: 300, rotation: 0 },
  opacity: 1,
  style: { ...DEFAULT_THEME.text },
  ...more,
});
const slide = (id: string, more: Partial<Slide> = {}): Slide => ({ id, objects: [], ...more });
const deck = (...sections: Slide[][]): Presentation =>
  ({
    id: 'p',
    kind: 'slides',
    title: 'Deck',
    meta: {},
    sections: sections.map((slides, i) => ({ id: `s${i}`, label: '', short: '', slides })),
  }) as unknown as Presentation;
const ids = (p: Presentation) => p.sections.map((s) => s.slides.map((x) => x.id).join(''));

/** Types `keys` at the end of a box, as the editor's field does. */
function type(o: TextObject, keys: string): TextObject {
  let at = o;
  for (const k of keys) {
    const next = at.text + k;
    at = startedList(at, next, next.length)?.object ?? { ...at, text: next };
  }
  return at;
}

describe('lists that start as they are typed', () => {
  it('a dash, a star or "1." and a space at the start of a line', () => {
    expect(type(text(''), '- Bring')).toMatchObject({ text: 'Bring', paras: [{ bullet: { char: '•' } }] });
    expect(type(text('One\n'), '1. Two')).toMatchObject({
      text: 'One\nTwo',
      paras: [null, { bullet: { auto: 'arabicPeriod' } }],
    });
    expect(type(text(''), 'a - b').paras).toBeUndefined();
  });
  it('Tab takes a point in, Enter on an empty one comes out again, then ends the list', () => {
    const o = type(text(''), '- One');
    const inner = listKey(o, 'Tab', false, 3, 3)!;
    expect(inner.paras![0]!.level).toBe(1);
    const empty = { ...inner, text: '', paras: inner.paras };
    const out = listKey(empty, 'Enter', false, 0, 0)!;
    expect(out.paras?.[0]?.level ?? 0).toBe(0);
    expect(listKey(out, 'Enter', false, 0, 0)!.paras?.[0]?.bullet).toBeUndefined();
    expect(listKey(text('One'), 'Tab', false, 0, 0)).toBeUndefined();
  });
});

describe('the paragraphs of a whole box', () => {
  const list = (n: number): TextObject['paras'] =>
    Array.from({ length: n }, () => ({ bullet: { char: '•' }, indentPx: 54, firstLinePx: -54 }));
  const open = () => {
    const p = deck([slide('a', { objects: [text('One\nTwo\nThree', { paras: list(3) })] })]);
    openPresentation({ ...p, arrangements: [], themeId: 'default' } as unknown as Presentation);
    selectObject('t');
  };
  const box = () => useEditor.getState().draft!.sections[0]!.slides[0]!.objects[0] as TextObject;
  const range = () => paragraphRange(useEditor.getState(), box().text);

  it('a caret left by typing is no choice of one; the caret being typed at, one in the panel and a selection are', () => {
    open();
    const all = { start: 0, end: 13 };
    expect(range()).toEqual(all);
    startInlineEditing('t', { start: 9, end: 9 });
    expect(range()).toEqual({ start: 9, end: 9 });
    stopInlineEditing();
    expect(range()).toEqual(all);
    setTextRange({ start: 5, end: 5, panel: true });
    expect(range()).toEqual({ start: 5, end: 5 });
    setTextRange({ start: 0, end: 5 });
    expect(range()).toEqual({ start: 0, end: 5 });
  });
  it('numbers, then none, for all of them: one step each', () => {
    open();
    const { start, end } = range();
    setParagraphs('t', start, end, { bullet: { auto: 'arabicPeriod' } });
    expect(box().paras!.map((q) => q?.bullet?.auto)).toEqual(Array(3).fill('arabicPeriod'));
    removeBullets('t', start, end);
    expect(box().paras ?? []).toEqual([]);
    undo();
    expect(box().paras!.map((q) => q?.bullet?.auto)).toEqual(Array(3).fill('arabicPeriod'));
    undo();
    expect(box().paras).toEqual(list(3));
  });
  it('the box’s alignment is that of paragraphs with one of their own too', () => {
    open();
    setParagraphs('t', 0, 0, { align: 'right' });
    const f = textFormat({ o: box(), range: { start: 0, end: 0 }, off: false, setStyle: () => {} });
    expect(f.align).toBeUndefined();
    f.setAlign('center');
    expect(box().paras!.map((q) => q?.align ?? box().style.align)).toEqual(Array(3).fill('center'));
  });
});

it('without its bullet a paragraph loses the indent that made room for it, and keeps the rest', () => {
  const o = text('One\nTwo\nmore\nThree\nFour\nFive', {
    paras: [
      { bullet: { char: '•' }, indentPx: 54, firstLinePx: -54 },
      // Moved in by 72 as well, with a second line of its own.
      { bullet: { auto: 'arabicPeriod' }, indentPx: 126, firstLinePx: -54, align: 'right' },
      { soft: true },
      // An indent somebody gave it first: the list changed nothing.
      { bullet: { char: '•' }, indentPx: 40 },
      // No bullet: a hanging line that is its own.
      { indentPx: 54, firstLinePx: -54 },
      { bullet: { char: '•' }, indentPx: 54, firstLinePx: -54 },
    ],
  });
  expect(withoutBullets(o, 0, o.text.indexOf('Five') - 1).paras).toEqual([
    null,
    { indentPx: 72, align: 'right' },
    { soft: true },
    { indentPx: 40 },
    { indentPx: 54, firstLinePx: -54 },
    { bullet: { char: '•' }, indentPx: 54, firstLinePx: -54 },
  ]);
});

it('a deck title’s field is as wide as its words: Chinese, Japanese, Korean and emoji count double', () => {
  expect(titleWidth('')).toBe(8);
  expect(titleWidth('Sunday')).toBe(8);
  expect(titleWidth('Calm Focus Manifesto')).toBe(22);
  expect(titleWidth('春天的茶文化')).toBe(14);
  expect(titleWidth('주일 예배')).toBe(11);
  expect(titleWidth('🎄 Carols')).toBe(11);
  expect(titleWidth('春'.repeat(50))).toBe(46);
});

it('only a layout’s box with no words in it takes the ones pasted', () => {
  const ph = { origin: { src: 'ordo', ph: 'body' } };
  expect(emptyPlaceholder(text('', ph))).toBe(true);
  expect(emptyPlaceholder(text(' \n', ph))).toBe(true);
  expect(emptyPlaceholder(text('Words', ph))).toBe(false);
  expect(emptyPlaceholder(text(''))).toBe(false);
  expect(emptyPlaceholder(text('', { ...ph, lock: 'all' }))).toBe(false);
  expect(emptyPlaceholder(text('', { ...ph, locked: true }))).toBe(false);
});

it('several slides move together, in their order, also to another section', () => {
  const p = deck([slide('a'), slide('b'), slide('c'), slide('d')], [slide('e')]);
  const before = ids(p);
  expect(ids(moveSlides(p, ['a', 'c'], 'c', 's0', 3))).toEqual(['bdac', 'e']);
  expect(ids(moveSlides(p, ['a', 'c'], 'a', 's1', 1))).toEqual(['bd', 'eac']);
  expect(ids(p)).toEqual(before);
});

it('range slide picks extend, shrink, cross the anchor, and clear on a plain step', () => {
  const p = deck([slide('a'), slide('b'), slide('c'), slide('d')], [slide('e')]);
  openPresentation(p);
  useSlidePicks.setState({ ids: [], anchor: undefined });

  pickSlide('b');
  expect(pickedSlides()).toEqual(['b']);
  expect(useEditor.getState().slideId).toBe('b');

  // Extending downward keeps 'b' as the anchor and moves the active slide.
  pickSlide('c', { range: true });
  expect(pickedSlides()).toEqual(['b', 'c']);
  expect(useEditor.getState().slideId).toBe('c');

  pickSlide('d', { range: true });
  expect(pickedSlides()).toEqual(['b', 'c', 'd']);
  expect(useEditor.getState().slideId).toBe('d');

  // Stepping back upward shrinks toward the anchor, then crosses it.
  pickSlide('c', { range: true });
  expect(pickedSlides()).toEqual(['b', 'c']);
  expect(useEditor.getState().slideId).toBe('c');

  pickSlide('b', { range: true });
  expect(pickedSlides()).toEqual(['b']);
  expect(useSlidePicks.getState().ids).toEqual([]);

  pickSlide('a', { range: true });
  expect(pickedSlides()).toEqual(['a', 'b']);
  expect(useEditor.getState().slideId).toBe('a');

  // A plain step clears the multi-selection.
  pickSlide('b');
  expect(pickedSlides()).toEqual(['b']);
  expect(useSlidePicks.getState().ids).toEqual([]);
});

describe('a new text box', () => {
  it('shrinks its words to fit where Decks adds it, and is as it was in Booth', () => {
    expect(newText(DEFAULT_THEME, 'Placeholder', true).style.autofit).toBe('shrink');
    expect(newText(DEFAULT_THEME, 'Placeholder').style).toEqual(DEFAULT_THEME.textBoxDefaults);
  });
});

describe('layouts of the deck', () => {
  const made = () => {
    const one = setNumbers(deck([slide('a')]), true);
    const { p } = addLayoutSlide(one, 'points', 'a') as { p: Presentation };
    return p;
  };
  it('every slide shows its number, and none of it is stored on the slide', () => {
    const p = made();
    const [a, b] = p.sections[0]!.slides;
    const last = (s: Slide) => (dressedSlide(p, s).objects.at(-1) as TextObject).text;
    const numbers = (s: Slide) =>
      dressedSlide(p, s).objects.flatMap((o) =>
        o.type === 'text' && o.origin?.role === 'slideNumber' ? [o.text] : [],
      );
    expect(numbers(a!)).toEqual(['1']);
    expect(numbers(b!)).toEqual(['2']);
    expect(last(a!)).toBe('1');
    expect(JSON.stringify(p.sections)).not.toContain('slideNumber');
    expect(dressedDeck(p)).toBe(dressedDeck(p));
    expect(dressedDeck(deck([slide('a')])).sections[0]!.slides[0]!.objects).toEqual([]);
  });
  it('a changed layout changes its slides, but not what was changed by hand', () => {
    const p = made();
    const b = p.sections[0]!.slides[1]!;
    const own = (s: Slide, ph: string) =>
      s.objects.find((o): o is TextObject => o.type === 'text' && o.origin?.ph === ph)!;
    const mine: Presentation = {
      ...p,
      sections: [
        {
          ...p.sections[0]!,
          slides: [
            b,
            {
              ...b,
              id: 'c',
              objects: b.objects.map((o) =>
                o === own(b, 'title')
                  ? { ...own(b, 'title'), box: { x: 1, y: 2, w: 3, h: 4, rotation: 0 } }
                  : o,
              ),
            },
          ],
        },
      ],
    };
    const next = updateLayout(mine, 'points', (l) => ({
      ...l,
      slide: {
        ...l.slide,
        objects: l.slide.objects.map((o) =>
          o.type === 'text' && o.origin?.ph === 'title'
            ? { ...o, box: { ...o.box, x: 500 }, style: { ...o.style, fontSizePx: 40 } }
            : o,
        ),
      },
    }));
    const [x, y] = followLayouts(mine, next).sections[0]!.slides;
    expect(own(x!, 'title')).toMatchObject({ box: { x: 500 }, style: { fontSizePx: 40 } });
    expect(own(y!, 'title')).toMatchObject({ box: { x: 1 }, style: { fontSizePx: 40 } });
    expect(next.meta.layouts!.some((l) => l.id === EVERY_LAYOUT)).toBe(true);
  });
});

it('a painted box takes the look and keeps its words, place and links', () => {
  const from = text('From', { style: { ...DEFAULT_THEME.text, fontSizePx: 30, fontStyle: 'italic' } });
  const to = text('Our site', {
    id: 'u',
    runs: [{ start: 4, end: 8, link: 'https://a.org/', fontWeight: 900 }],
  });
  const out = painted(to, { from } as Parameters<typeof painted>[1]) as TextObject;
  expect(out).toMatchObject({
    id: 'u',
    text: 'Our site',
    box: to.box,
    style: { fontSizePx: 30, fontStyle: 'italic' },
  });
  expect(out.runs).toEqual([{ start: 4, end: 8, link: 'https://a.org/', underline: true }]);
});

it('spelling looks at English words only', () => {
  expect(
    wordsOf('Bring 3 friends’ ESV to ourchurch.org/kids or mail@a.org, 你好').map((w) => w.word),
  ).toEqual(['Bring', 'friends', 'to', 'or']);
});

it('a link is a web, mail or phone address, or a slide', () => {
  expect(safeLink('church.org/kids')).toBe('https://church.org/kids');
  expect(safeLink('a@b.org')).toBe('mailto:a@b.org');
  expect(safeLink('slide:x')).toBe('slide:x');
  for (const bad of ['javascript:alert(1)', 'file:///etc', 'data:text/html,x', 'words', '', undefined])
    expect(safeLink(bad)).toBeUndefined();
});
