/** Placeholders of a layout's own, and what an empty one asks for (design/31 §4.4). */
import {
  dressedSlide,
  EVERY_LAYOUT,
  layoutArt,
  Presentation,
  PROMPT_MAX,
  shownDeck,
  type Slide,
  type SlideObject,
  type TextObject,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';
import { duplicateObjects } from '../src/views/editor/ops/group.ts';
import { pasteObjects } from '../src/views/editor/ops/clipboard.ts';
import {
  addLayoutSlide,
  addPlaceholder,
  followLayouts,
  layoutSlide,
  layoutTile,
  relayoutSlide,
  setPlaceholder,
  setPrompt,
  slideOf,
  updateLayout,
  withLayouts,
} from '../src/views/editor/ops/layouts.ts';
import { promptFor } from '../src/views/editor/prompts.ts';

const deck = (...slides: Slide[]): Presentation =>
  withLayouts(
    Presentation.parse({
      id: 'p',
      rev: 1,
      title: 'Deck',
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: 'sec', label: '', short: '', slides }],
      arrangements: [],
      archived: false,
    }),
  );
const points = (title = '', body = ''): Slide => ({
  ...layoutSlide('points', DEFAULT_LOOK, { title, body }),
  id: 's',
});
const layoutOf = (p: Presentation, id = 'points') => p.meta.layouts!.find((l) => l.id === id)!.slide;
const texts = (s: Slide) => s.objects.filter((o): o is TextObject => o.type === 'text');
const one = (p: Presentation) => p.sections[0]!.slides[0]!;
/** An edit of the layouts as the editor makes it. */
const step = (p: Presentation, fn: (q: Presentation) => Presentation) => followLayouts(p, fn(p));
/** `points` with a box of its own that asks for `prompt`. */
function withBox(p: Presentation, prompt: string): { p: Presentation; id: string; ph: string } {
  let id = '';
  const q = step(p, (x) => {
    const r = addPlaceholder(x, 'points');
    id = r.id!;
    return setPrompt(r.p, 'points', id, prompt);
  });
  return { p: q, id, ph: layoutOf(q).objects.find((o) => o.id === id)!.origin!.ph! };
}

describe('a placeholder of a layout', () => {
  it('is an empty box with its prompt on a new slide, and on one put in the layout again', () => {
    const { p, ph } = withBox(deck(points('Grace', 'One')), 'Song and key');
    expect(texts(one(p))).toHaveLength(2);
    const r = addLayoutSlide(p, 'points', 's');
    const made = r.p.sections[0]!.slides.find((s) => s.id === r.id)!;
    expect(texts(made).map((o) => [o.text, o.prompt])).toEqual([
      ['', undefined],
      ['', undefined],
      ['', 'Song and key'],
    ]);
    const again = relayoutSlide(one(p), 'points', p);
    expect(texts(again).map((o) => o.text)).toEqual(['Grace', 'One', '']);
    expect(texts(again)[2]).toMatchObject({ prompt: 'Song and key', origin: { ph } });
  });

  it('shows its prompt in the editor and on tiles, and on no screen', () => {
    const { p } = withBox(deck(), 'Song and key');
    const s = slideOf(p, 'points');
    const o = texts(s)[2]!;
    expect(promptFor(o, s, s, undefined, 0.5).text).toBe('Song and key');
    expect(texts(layoutTile(p, 'points', { title: 'T' })).map((x) => x.text)).toEqual([
      'T',
      'Words',
      'Song and key',
    ]);
    const shown = shownDeck({ ...p, sections: [{ id: 'sec', label: '', short: '', slides: [s] }] });
    expect(JSON.stringify(shown)).not.toContain('Song and key');
    expect(texts(one(shown))).toHaveLength(3);
  });

  it('what it asks for changes on the slides, words or none; words typed there stay', () => {
    const { p, id } = withBox(deck(points('Grace')), 'Song');
    const own = relayoutSlide(one(p), 'points', p);
    const typed = {
      ...own,
      id: 't',
      objects: own.objects.map((o) => (o.type === 'text' && o.prompt ? { ...o, text: 'Be Thou' } : o)),
    };
    const has = { ...p, sections: [{ ...p.sections[0]!, slides: [own, typed] }] };
    const q = step(has, (x) => setPrompt(x, 'points', id, 'Song, key and tempo'));
    expect(q.sections[0]!.slides.map((s) => texts(s)[2])).toMatchObject([
      { text: '', prompt: 'Song, key and tempo' },
      { text: 'Be Thou', prompt: 'Song, key and tempo' },
    ]);
    const none = step(q, (x) => setPrompt(x, 'points', id, ''));
    expect(texts(one(none))[2]!.prompt).toBeUndefined();
    // Taken off the layout: the slides keep their boxes.
    const gone = step(q, (x) =>
      updateLayout(x, 'points', (l) => ({
        ...l,
        slide: { ...l.slide, objects: l.slide.objects.filter((o) => o.id !== id) },
      })),
    );
    expect(gone.sections).toEqual(q.sections);
    expect(texts(relayoutSlide(gone.sections[0]!.slides[1]!, 'points', gone)).map((o) => o.text)).toContain(
      'Be Thou',
    );
  });

  it('a prompt longer than can be stored is cut, and a damaged one is dropped with its box kept', () => {
    const { p } = withBox(deck(), 'x'.repeat(PROMPT_MAX + 50));
    const s = slideOf(p, 'points');
    expect(texts(s)[2]!.prompt).toHaveLength(PROMPT_MAX);
    const bad = {
      ...p,
      sections: [
        {
          ...p.sections[0]!,
          slides: [{ ...s, objects: s.objects.map((o) => ({ ...o, prompt: 'x'.repeat(PROMPT_MAX + 1) })) }],
        },
      ],
    };
    const read = Presentation.parse(bad);
    expect(texts(one(read)).map((o) => o.prompt)).toEqual([undefined, undefined, undefined]);
  });
});

describe('fixed text and placeholders', () => {
  const caption = (text: string): SlideObject => {
    const { origin: _o, ...o } = texts(points('', text))[1]!;
    return { ...o, id: 'cap' };
  };
  const withText = (p: Presentation) =>
    step(p, (q) =>
      updateLayout(q, 'points', (l) => ({
        ...l,
        slide: { ...l.slide, objects: [...l.slide.objects, caption('Lyrics by')] },
      })),
    );

  it('a text box is the same on every slide until it is made a placeholder, and again when it is made fixed', () => {
    const p = withText(deck(points('Grace')));
    const art = (q: Presentation) => layoutArt(layoutOf(q)).map((o) => (o as TextObject).text);
    expect(art(p)).toEqual(['Lyrics by']);
    const on = step(p, (q) => setPlaceholder(q, 'points', 'cap', true));
    expect(art(on)).toEqual([]);
    expect(texts(dressedSlide(on, one(on))).map((o) => o.text)).not.toContain('Lyrics by');
    expect(texts(slideOf(on, 'points'))[2]).toMatchObject({ text: '', prompt: 'Lyrics by' });
    const off = step(on, (q) => setPlaceholder(q, 'points', 'cap', false));
    expect(art(off)).toEqual(['Lyrics by']);
    expect(off.sections).toEqual(on.sections);
  });

  it('turned off and on it is the placeholder it was, the title too, unless there is another by now', () => {
    const p = deck(points('Grace'));
    const title = texts(layoutOf(p))[0]!;
    const off = step(p, (q) => setPlaceholder(q, 'points', title.id, false));
    expect(texts(layoutOf(off))[0]!.origin?.ph).toBeUndefined();
    expect(texts(one(off))[0]!.text).toBe('Grace');
    const on = step(off, (q) => setPlaceholder(q, 'points', title.id, true));
    expect(texts(layoutOf(on))[0]!.origin?.ph).toBe('title');
    const two = step(
      off,
      (q) => pasteObjects(q, layoutOf(q).id, [{ ...title, id: 'x' }], { dx: 0, dy: 0 }).p,
    );
    const both = step(two, (q) => setPlaceholder(q, 'points', title.id, true));
    const phs = texts(layoutOf(both)).map((o) => o.origin?.ph);
    expect(new Set(phs).size).toBe(3);
  });

  it('there are none on "Every slide"', () => {
    const p = deck();
    expect(addPlaceholder(p, EVERY_LAYOUT)).toEqual({ p });
    const q = updateLayout(p, EVERY_LAYOUT, (l) => ({
      ...l,
      slide: { ...l.slide, objects: [...l.slide.objects, caption('Grace Church')] },
    }));
    expect(setPlaceholder(q, EVERY_LAYOUT, 'cap', true).meta.layouts![0]!.slide).toBe(
      q.meta.layouts![0]!.slide,
    );
  });
});

describe('two placeholders', () => {
  it('a copy on a layout is one of its own: each is followed, filled and kept apart', () => {
    const a = withBox(deck(points('Grace')), 'Song');
    const p = step(a.p, (q) => duplicateObjects(q, layoutOf(q).id, [a.id]).p);
    const [, , first, second] = texts(layoutOf(p));
    expect(first!.origin!.ph).toBe(a.ph);
    expect(second!.origin!.ph).toMatch(/^body:/);
    expect(second!.origin!.ph).not.toBe(a.ph);

    const s = relayoutSlide(one(p), 'points', p);
    const filled = {
      ...s,
      objects: s.objects.map((o) => (o.origin?.ph === second!.origin!.ph ? { ...o, text: 'Second' } : o)),
    } as Slide;
    const has = { ...p, sections: [{ ...p.sections[0]!, slides: [filled] }] };
    const moved = step(has, (q) =>
      updateLayout(setPrompt(q, 'points', second!.id, 'Key'), 'points', (l) => ({
        ...l,
        slide: {
          ...l.slide,
          objects: l.slide.objects.map((o) => (o.id === second!.id ? { ...o, box: { ...o.box, x: 7 } } : o)),
        },
      })),
    );
    expect(texts(one(moved)).slice(2)).toMatchObject([
      { text: '', prompt: 'Song', box: first!.box },
      { text: 'Second', prompt: 'Key', box: { x: 7 } },
    ]);
    // Laid out again, the words stay in their own box though the one before it is empty.
    const again = texts(relayoutSlide(one(moved), 'points', moved));
    expect(again.find((o) => o.text === 'Second')!.origin!.ph).toBe(second!.origin!.ph);
    expect(again.map((o) => o.text).sort()).toEqual(['', '', 'Grace', 'Second']);
  });

  it('a copied title is a title, and a copy on a slide stays as it was', () => {
    const p = deck(points('Grace'));
    const q = step(p, (x) => duplicateObjects(x, layoutOf(x).id, [texts(layoutOf(x))[0]!.id]).p);
    const phs = texts(layoutOf(q)).map((o) => o.origin!.ph!);
    expect(phs[0]).toBe('title');
    expect(phs[1]).toMatch(/^title:/);
    const r = step(p, (x) => duplicateObjects(x, 's', [texts(one(x))[0]!.id]).p);
    expect(texts(one(r)).map((o) => o.origin!.ph)).toEqual(['title', 'title', 'body']);
  });
});
