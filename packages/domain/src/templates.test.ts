import { describe, expect, it } from 'vitest';
import type { Presentation, Slide } from './schemas.ts';
import { templateFrom, toAskAbout, withOrigin, withTemplateOf } from './templates.ts';

let n = 0;
const newId = () => `new-${++n}`;
const text = (id: string, words: string, more: object = {}): Slide['objects'][number] =>
  ({
    id,
    type: 'text',
    text: words,
    box: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
    style: {},
    opacity: 1,
    ...more,
  }) as never;
const deck = (slides: unknown[], more: object = {}): Presentation =>
  ({
    id: 'd',
    rev: 4,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: ['private'], author: 'Nina' },
    sections: [{ id: 's', label: 'Slides', short: 'S', slides }],
    arrangements: [],
    folderId: 'f',
    source: { kind: 'pptx', fileId: 'FILE' },
    archived: false,
    ...more,
  }) as never;
const from = (p: Presentation, o: { notes?: boolean; hidden?: boolean } = {}) =>
  templateFrom(p, { id: 't', title: 'T', ...o }, newId);

describe('what a template takes of a deck', () => {
  it('leaves out its file, its place, who made it, notes, hidden slides and second versions', () => {
    const p = deck([
      {
        id: 'a',
        objects: [text('1', 'Words')],
        notes: 'NOTE',
        pptx: { fileId: 'FILE', index: 0, class: 'native', version: 1, artText: 'ART' },
      },
      { id: 'b', objects: [], hidden: true },
      { id: 'c', objects: [], secondOf: { by: 'Omar', of: 'a' } },
    ]);
    expect(toAskAbout(p)).toEqual({ notes: 1, hidden: 1 });
    const t = from(p);
    expect(t.sections[0]!.slides.map((s) => s.id)).toEqual(['a']);
    expect(JSON.stringify(t)).not.toMatch(/FILE|NOTE|ART|Nina|private|"f"/);
    expect(t.meta.template).toBe(true);
    expect(
      from(p, { notes: true, hidden: true }).sections[0]!.slides.map((s) => s.notes ?? s.hidden),
    ).toEqual(['NOTE', true]);
  });

  it('keeps what a slide shows when that is a picture of its page', () => {
    const t = from(
      deck([{ id: 'a', objects: [], imported: { fileId: 'FILE', page: 1, imageMediaId: 'pic' } }]),
    );
    expect(t.sections[0]!.slides[0]!.objects).toMatchObject([{ type: 'image', mediaId: 'pic' }]);
  });

  it('blots out paragraphs that are not shown, and drops links to slides that are not in it', () => {
    const t = from(
      deck([
        {
          id: 'a',
          objects: [text('1', 'Shown\nSecret plan', { paras: [null, { hidden: true }], link: 'slide:b' })],
        },
        { id: 'b', objects: [], hidden: true },
      ]),
    );
    const [o] = t.sections[0]!.slides[0]!.objects;
    expect(o).toMatchObject({ text: 'Shown\nxxxxxx xxxx' });
    expect(o!.link).toBeUndefined();
  });

  it('has a slide when all of the deck’s are hidden', () => {
    expect(from(deck([{ id: 'a', objects: [], hidden: true }])).sections[0]!.slides).toHaveLength(1);
  });
});

describe('the mark and the origin', () => {
  const t = deck([], { id: 't', rev: 7, meta: { tags: [], template: true } });
  it('come from what was there, whatever a save says', () => {
    const d = deck([], { meta: { tags: [], fromTemplate: { id: 't', rev: 7 } } });
    expect(withTemplateOf(t, deck([])).meta.template).toBe(true);
    expect(withTemplateOf(d, t).meta).toEqual({ tags: [], fromTemplate: { id: 't', rev: 7 } });
    expect(withTemplateOf(undefined, t).meta).toEqual({ tags: [] });
    expect(withTemplateOf(t, t)).toBe(t);
  });
  it('are given when it is made: from a template, as a copy, as a template', () => {
    const d = withOrigin(deck([]), t);
    expect(d.meta.fromTemplate).toEqual({ id: 't', rev: 7 });
    expect(withOrigin(deck([]), d).meta.fromTemplate).toEqual({ id: 't', rev: 7 });
    expect(
      withOrigin(deck([], { meta: { tags: [], fromTemplate: { id: 'x', rev: 1 } } }), undefined).meta,
    ).toEqual({ tags: [] });
    const again = withOrigin({ ...t, folderId: 'f' }, d);
    expect(again.meta.fromTemplate).toBeUndefined();
    expect(again.folderId).toBeUndefined();
  });
});
