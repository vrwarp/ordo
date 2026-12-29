import {
  DEFAULT_THEME,
  lyricSlide,
  type Playlist,
  Presentation,
  type Section,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { mergeTheirs, withOurs } from '../src/core/clash.ts';
import { sameContent } from '../src/core/sendHome.ts';

/** Both changed the same (design/42 step 9): everything that fits is kept, and ours can be had for each place that does not. */

const slide = (id: string, text: string): Slide => {
  const s = lyricSlide(text, DEFAULT_THEME);
  return { ...s, id, lyricObjectId: `t${id}`, objects: [{ ...(s.objects[0] as TextObject), id: `t${id}` }] };
};
const section = (id: string, ...slides: Slide[]): Section => ({ id, label: id, short: id, slides });
const base: Presentation = {
  id: 'p',
  rev: 1,
  title: 'Song',
  kind: 'song',
  meta: { tags: [] },
  sections: [section('v1', slide('a', 'one'), slide('b', 'two')), section('v2', slide('c', 'three'))],
  arrangements: [{ id: 'x', name: 'Default', sectionIds: ['v1', 'v2'] }],
  archived: false,
};
type Change = (p: Presentation) => Presentation;
const at =
  (id: string, f: (s: Slide) => Slide | undefined): Change =>
  (p) => ({
    ...p,
    sections: p.sections.map((s) => ({
      ...s,
      slides: s.slides.flatMap((x) => (x.id === id ? (f(x) ?? []) : x)),
    })),
  });
const say = (id: string, text: string): Change =>
  at(id, (s) => ({ ...s, objects: [{ ...(s.objects[0] as TextObject), text }] }));
const gone = (id: string): Change => at(id, () => undefined);
const all =
  (...f: Change[]): Change =>
  (p) =>
    f.reduce((x, g) => g(x), p);
const words = (p: Presentation) =>
  p.sections.map((s) => s.slides.map((x) => (x.objects[0] as TextObject).text).join('+')).join('|');

const CASES: [string, Change, Change, theirs: string, ours: string][] = [
  ['the same line', say('a', 'ours'), say('a', 'theirs'), 'theirs+two|three', 'ours+two|three'],
  ['a slide they deleted', say('a', 'ours'), gone('a'), 'two|three', 'ours+two|three'],
  ['a slide we deleted', gone('a'), say('a', 'theirs'), 'theirs+two|three', 'two|three'],
  [
    'a part they deleted',
    say('c', 'ours'),
    (p) => ({
      ...p,
      sections: p.sections.slice(0, 1),
      arrangements: [{ ...p.arrangements[0]!, sectionIds: ['v1'] }],
    }),
    'one+two',
    'one+two|ours',
  ],
  [
    'the title and a line',
    all(say('b', 'ours'), (p) => ({ ...p, title: 'Ours' })),
    all(say('b', 'theirs'), (p) => ({ ...p, title: 'Theirs' })),
    'one+theirs|three',
    'one+ours|three',
  ],
  [
    'the notes of a slide',
    at('a', (s) => ({ ...s, notes: 'ours' })),
    at('a', (s) => ({ ...s, notes: 'theirs' })),
    'one+two|three',
    'one+two|three',
  ],
  [
    'the order',
    (p) => ({ ...p, sections: [section('v1', slide('b', 'two'), slide('a', 'one')), p.sections[1]!] }),
    (p) => ({
      ...p,
      sections: [section('v1', slide('x', 'new'), slide('b', 'two'), slide('a', 'one')), p.sections[1]!],
    }),
    'new+two+one|three',
    'new+two+one|three',
  ],
];

describe('a deck', () => {
  for (const [name, mine, yours, theirWords, ourWords] of CASES)
    it(name, () => {
      const ours = { ...mine(base), rev: 5 };
      // They changed another slide's title too, or nothing else: it is always kept.
      const theirs = { ...yours(base), rev: 9 };
      const { merged, clashes } = mergeTheirs('presentation', base, ours, theirs);
      expect(words(merged as Presentation)).toBe(theirWords);
      expect(merged.rev).toBe(9);
      expect(Presentation.safeParse(merged).success).toBe(true);
      const taken = clashes.reduce(
        (x, c) => withOurs('presentation', x, ours, base, c) as Presentation,
        merged as Presentation,
      );
      expect(words(taken)).toBe(ourWords);
      expect(taken.rev).toBe(9);
      if (clashes.length) expect(taken.title).toBe(ours.title);
      expect(Presentation.safeParse(taken).success).toBe(true);
    });

  it('keeps everything of both that fits beside the one that does not', () => {
    const ours = all(say('a', 'ours'), say('c', 'only ours'))(base);
    const theirs = { ...all(say('a', 'theirs'), say('b', 'only theirs'))(base), rev: 2 };
    const { merged, clashes } = mergeTheirs('presentation', base, ours, theirs);
    expect(words(merged as Presentation)).toBe('theirs+only theirs|only ours');
    expect(clashes).toMatchObject([{ slideId: 'a', ours: { text: 'ours' }, theirs: { text: 'theirs' } }]);
  });

  it('nothing is lost silently: any two versions either merge whole, or say where not', () => {
    const changes: Change[] = [
      ...['a', 'b', 'c'].flatMap((id) => [say(id, 'X'), say(id, 'Y'), gone(id)]),
      (p) => ({ ...p, title: 'X' }),
      (p) => ({ ...p, title: 'Y' }),
      (p) => ({ ...p, sections: [...p.sections].reverse() }),
      (p) => ({ ...p, sections: p.sections.map((s) => ({ ...s, label: 'X' })) }),
      (p) => ({ ...p, sections: [section('n', slide('n', 'new')), ...p.sections] }),
    ];
    for (const a of changes)
      for (const b of changes)
        for (const c of changes) {
          const ours = all(a, c)(base);
          const theirs = b(base);
          const { merged, clashes } = mergeTheirs('presentation', base, ours, theirs);
          if (!clashes.length) continue;
          for (const x of clashes) expect(x.what).not.toBe('');
          expect(sameContent(merged, ours)).toBe(false);
          expect(Presentation.safeParse(merged).success).toBe(true);
        }
  });
});

describe('a playlist', () => {
  const row = (id: string, skipped = false): Playlist['items'][number] => ({
    id,
    kind: 'presentation',
    presentationId: id,
    ...(skipped ? { skipped: true } : {}),
  });
  const list = (name: string, ...items: Playlist['items']): Playlist => ({ id: 'l', rev: 1, name, items });
  it('has theirs where both changed one item, and ours there once it is taken', () => {
    const was = list('Sunday', row('a'), row('b'));
    const ours = list('Ours', row('a'), row('b'), row('c'));
    const theirs = list('Theirs', row('a', true), row('b'));
    const { merged, clashes } = mergeTheirs('playlist', was, ours, theirs, (it) => it.id);
    expect(merged).toMatchObject({ name: 'Theirs', items: [row('a', true), row('b'), row('c')] });
    expect(clashes).toMatchObject([{ ours: { text: 'a\nb\nc' }, theirs: { text: 'a (skipped)\nb' } }]);
    expect(withOurs('playlist', merged, ours, was, clashes[0]!)).toMatchObject({
      name: 'Ours',
      items: [row('a', true), row('b'), row('c')],
    });
  });
});

describe('what is for the band', () => {
  const chart =
    (c: string): Change =>
    (p) => ({
      ...p,
      sections: p.sections.map((s) =>
        s.id === 'v1' ? { ...s, chart: [{ text: 'one', chords: [{ at: 0, c }] }] } : s,
      ),
    });
  it('a chord that both changed is compared like a word, and ours can be taken', () => {
    const was = chart('G')(base);
    const ours = chart('Em')(was);
    const { merged, clashes } = mergeTheirs('presentation', was, ours, chart('C')(was));
    expect(clashes.map((c) => [c.ours.text, c.theirs.text])).toEqual([['[Em]one\ntwo', '[C]one\ntwo']]);
    const taken = withOurs('presentation', merged, ours, was, clashes[0]!) as Presentation;
    expect(taken.sections[0]!.chart![0]!.chords[0]!.c).toBe('Em');
  });
  it('a key that both set is one line, and nothing else of the plan is lost', () => {
    const plan = (key?: string, note?: string): Playlist => ({
      id: 'l',
      rev: 1,
      name: 'Sunday',
      items: [
        {
          id: 'i',
          kind: 'presentation',
          presentationId: 'p',
          ...(key || note ? { band: { ...(key ? { key } : {}), ...(note ? { note } : {}) } } : {}),
        } as Playlist['items'][number],
      ],
    });
    const ours = plan('A');
    const { merged, clashes } = mergeTheirs('playlist', plan(), ours, plan('B', 'Soft'), () => 'Song');
    expect(clashes).toMatchObject([
      { what: 'Song: both set the key', ours: { text: 'A' }, theirs: { text: 'B' } },
    ]);
    expect((withOurs('playlist', merged, ours, plan(), clashes[0]!) as Playlist).items[0]).toMatchObject({
      band: { key: 'A', note: 'Soft' },
    });
  });
});
