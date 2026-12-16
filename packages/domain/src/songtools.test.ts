import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { firstText, strapText } from './cues.ts';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { readableText } from './readable.ts';
import {
  hasHiddenParas,
  hiddenParas,
  MAX_REVEAL_STEPS,
  revealedObject,
  revealedText,
  revealGroups,
  withRevealStep,
} from './reveal.ts';
import type { Presentation, Slide, TextObject } from './schemas.ts';
import {
  bandParts,
  convertToSlides,
  convertToSong,
  sectionPlan,
  slideSectionLabel,
  translationObject,
} from './songops.ts';
import { SONG_TOOLS_ON } from './songtools.ts';

/*
 * B4 song tools (spec-b4-songs.md, owner OQ3/OQ4 narrow scope): the reveal steps, the band of a reveal step and of
 * a bilingual slide, and Convert to song. Pure functions; the switch is read by their callers (text2d, the editor).
 */

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
function text(id: string, t: string, extra: Partial<TextObject> = {}): TextObject {
  return {
    id,
    type: 'text',
    box: box(0, 0, 800, 400),
    text: t,
    style: { ...DEFAULT_LYRIC_STYLE },
    opacity: 1,
    ...extra,
  };
}
function slide(id: string, objects: TextObject[], extra: Partial<Slide> = {}): Slide {
  return { id, objects, ...extra } as Slide;
}
function pres(sections: { id: string; label: string; slides: Slide[] }[], extra: Partial<Presentation> = {}) {
  return {
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [] },
    sections: sections.map((s) => ({ ...s, short: s.label.slice(0, 2) })),
    arrangements: [],
    ...extra,
  } as Presentation;
}

describe('the switch', () => {
  it('is a boolean constant the callers inject as their default', () => {
    expect(typeof SONG_TOOLS_ON).toBe('boolean');
  });
});

describe('revealGroups', () => {
  it('makes one step per paragraph, soft lines following their head, blank lines joining the next step', () => {
    const o = text('t', 'A\nA2\n\nB\nC', { paras: [null, { soft: true }, null, null, null] });
    expect(revealGroups(o)).toEqual([[0, 1], [2, 3], [4]]);
  });
  it('puts trailing blank lines in the last step and a text of blanks in one step', () => {
    expect(revealGroups(text('t', 'A\nB\n\n'))).toEqual([[0], [1, 2, 3]]);
    expect(revealGroups(text('t', '\n\n'))).toEqual([[0, 1, 2]]);
  });
  it('caps the steps at MAX_REVEAL_STEPS: the rest join the last', () => {
    const lines = Array.from({ length: 80 }, (_, i) => `line ${i}`);
    const g = revealGroups(text('t', lines.join('\n')));
    expect(g).toHaveLength(MAX_REVEAL_STEPS);
    expect(g.flat()).toEqual(lines.map((_, i) => i));
    expect(g.at(-1)).toHaveLength(80 - MAX_REVEAL_STEPS + 1);
  });
  it('makes no steps of a text past 5,000 paragraphs', () => {
    expect(revealGroups(text('t', 'x\n'.repeat(5000)))).toHaveLength(1);
  });
});

describe('withRevealStep and hiddenParas', () => {
  const o = text('t', 'One\nTwo\nThree', { paras: [{ align: 'center' }] });
  const g = revealGroups(o);
  it('hides the paragraphs of later steps and keeps the other styles', () => {
    const s0 = withRevealStep(o, g, 0);
    expect(hiddenParas(s0)).toEqual([false, true, true]);
    expect(s0.paras?.[0]).toEqual({ align: 'center' });
    expect(hiddenParas(withRevealStep(o, g, 1))).toEqual([false, false, true]);
  });
  it('the last step shows everything and a text without styles stays without them', () => {
    expect(withRevealStep(o, g, 2)).toBe(o);
    const plain = text('t', 'a\nb');
    const back = withRevealStep(withRevealStep(plain, revealGroups(plain), 0), revealGroups(plain), 1);
    expect(back.paras).toEqual([]);
    expect(hasHiddenParas(back)).toBe(false);
  });
  it('soft lines follow their paragraph', () => {
    expect(hiddenParas({ paras: [{ hidden: true }, { soft: true }, null, { hidden: true }] })).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(hiddenParas({ paras: [null, { soft: true }] })).toEqual([false, false]);
  });
});

describe('revealedText and revealedObject', () => {
  const numbered = text('t', 'Amazing grace\nHow sweet\nThe sound', {
    paras: [
      { bullet: { auto: 'arabicPeriod' } },
      { bullet: { auto: 'arabicPeriod' } },
      { bullet: { auto: 'arabicPeriod' } },
    ],
    runs: [{ start: 0, end: 7, fontWeight: 700 }],
  });
  it('is readableText when nothing is hidden', () => {
    expect(revealedText(numbered)).toBe(readableText(numbered));
    expect(revealedObject(numbered)).toBe(numbered);
  });
  it('drops hidden lines and keeps the numbers of the shown ones', () => {
    const s = withRevealStep(numbered, revealGroups(numbered), 1);
    expect(revealedText(s)).toBe(readableText(numbered).split('\n').slice(0, 2).join('\n'));
    const ob = revealedObject(s);
    expect(ob.text).toBe('Amazing grace\nHow sweet');
    expect(ob.runs).toEqual(numbered.runs);
    expect(readableText(ob)).toBe(revealedText(s));
    expect(revealedObject(s)).toBe(ob);
  });
  it('cuts a hidden first line too, the next paragraph keeping its own style', () => {
    const o = text('t', 'A\nB\nC', { paras: [{ hidden: true, align: 'left' }, { align: 'right' }, null] });
    const ob = revealedObject(o);
    expect(ob.text).toBe('B\nC');
    expect(ob.paras).toEqual([{ align: 'right' }]);
  });
});

describe('bandParts (the audience-facing lyric-only band)', () => {
  it('is undefined for a slide with nothing hidden and no translation (the band shows strapText)', () => {
    const s = slide('s', [text('a', 'Amazing grace')]);
    expect(bandParts(s)).toBeUndefined();
  });
  it('shows only the lines revealed of a step, while firstText (cue labels, stage) keeps the whole text', () => {
    const lyric = text('a', 'One\nTwo\nThree');
    const step = withRevealStep(lyric, revealGroups(lyric), 0);
    const s = slide('s', [step], { lyricObjectId: 'a' });
    expect(bandParts(s)).toEqual({ text: 'One', object: expect.objectContaining({ text: 'One' }) });
    expect(firstText(s)).toBe('One\nTwo\nThree');
    expect(strapText(s)).toBe('One\nTwo\nThree');
  });
  it('joins an imported translation box in reading order, each without its hidden lines', () => {
    const en = text('en', 'Amazing grace\nHow sweet', { box: box(1000, 100, 800, 400) });
    const ko = text('ko', '나 같은 죄인\n살리신 주', {
      box: box(100, 100, 800, 400),
      origin: { src: 'pptx', role: 'translation' },
      runs: [{ start: 0, end: 3, fontStyle: 'italic' as const }],
    });
    const s = slide('s', [en, ko], { lyricObjectId: 'en' });
    expect(translationObject(s)).toBe(ko);
    const b = bandParts(s)!;
    // Side by side: the left box (the translation here) first.
    expect(b.text).toBe('나 같은 죄인\n살리신 주\nAmazing grace\nHow sweet');
    expect(b.object?.runs?.[0]).toMatchObject({ start: 0, end: 3, fontStyle: 'italic' });
    const stepped = slide(
      's2',
      [withRevealStep(en, revealGroups(en), 0), withRevealStep(ko, revealGroups(ko), 0)],
      {
        lyricObjectId: 'en',
      },
    );
    expect(bandParts(stepped)!.text).toBe('나 같은 죄인\nAmazing grace');
  });
  it('never takes the lyric box itself, an empty box or a box without the role as the translation', () => {
    const a = text('a', 'Words', { origin: { src: 'pptx', role: 'translation' } });
    expect(translationObject(slide('s', [a], { lyricObjectId: 'a' }))).toBeUndefined();
    const empty = text('b', '  ', { origin: { src: 'pptx', role: 'translation' } });
    expect(translationObject(slide('s', [text('a', 'Words'), empty]))).toBeUndefined();
    expect(
      translationObject(
        slide('s', [text('a', 'Words'), text('b', 'Other', { origin: { src: 'pptx', role: 'body' } })]),
      ),
    ).toBeUndefined();
  });
  it('bounds the band text', () => {
    const big = 'x'.repeat(15_000);
    const s = slide('s', [text('a', big), text('b', big, { origin: { src: 'pptx', role: 'translation' } })]);
    const b = bandParts(s)!;
    expect(b.text.length).toBe(20_000);
    expect(b.object).toBeUndefined();
  });
});

describe('Convert to song', () => {
  const title = (id: string, t: string) =>
    text(id, t, { box: box(0, 0, 1920, 100), origin: { src: 'pptx', role: 'title' } });
  const deck = () =>
    pres(
      [
        {
          id: 'sec1',
          label: 'Slides',
          slides: [
            slide('s1', [text('l1', 'Welcome')]),
            slide('s2', [title('t2', 'Chorus'), text('l2', 'Line one\nLine two')], {
              lyricObjectId: 'l2',
              notes: 'n',
            }),
            slide('s3', [text('l3', 'Line three')]),
            slide('s4', [text('l4', 'Verse 1\nWords')]),
            slide('s5', [title('t5', 'Chorus'), text('l5', 'Line one\nLine two')], { lyricObjectId: 'l5' }),
          ],
        },
      ],
      { arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec1'] }] },
    );

  it('reads a label from a title box or from the first line of the lyric box', () => {
    expect(slideSectionLabel(deck().sections[0]!.slides[1]!)).toEqual({ label: 'Chorus', short: 'C' });
    expect(slideSectionLabel(deck().sections[0]!.slides[3]!)?.label).toBe('Verse 1');
    expect(slideSectionLabel(deck().sections[0]!.slides[0]!)).toBeNull();
  });

  it('plans sections at labels; the first part keeps the original id', () => {
    const plan = sectionPlan(deck());
    expect(plan.map((s) => [s.keepId, s.label, s.slideIds])).toEqual([
      ['sec1', 'Slides', ['s1']],
      [undefined, 'Chorus', ['s2', 's3']],
      [undefined, 'Verse 1', ['s4']],
      [undefined, 'Chorus', ['s5']],
    ]);
  });

  it('moves the slides unchanged, expands the arrangements and keeps every slide', () => {
    const p = deck();
    let n = 0;
    const out = convertToSong(p, () => `new${++n}`);
    expect(out.kind).toBe('song');
    expect(out.sections.map((s) => s.id)).toEqual(['sec1', 'new1', 'new2', 'new3']);
    expect(out.arrangements[0]!.sectionIds).toEqual(['sec1', 'new1', 'new2', 'new3']);
    const before = p.sections.flatMap((s) => s.slides);
    const after = out.sections.flatMap((s) => s.slides);
    expect(after).toEqual(before);
    for (let i = 0; i < before.length; i++) expect(after[i]).toBe(before[i]);
    expect(out.themeId).toBe(p.themeId);
    expect(out.meta).toBe(p.meta);
  });

  it('keeps consecutive slides with the same label in one section (a reveal, or a chorus over two slides)', () => {
    const p = pres([
      {
        id: 'x',
        label: 'Slides',
        slides: [
          slide('a', [title('ta', 'Chorus'), text('la', 'One')], { lyricObjectId: 'la' }),
          slide('b', [title('tb', 'Chorus'), text('lb', 'One\nTwo')], { lyricObjectId: 'lb' }),
          slide('c', [title('tc', 'Verse 1'), text('lc', 'Three')], { lyricObjectId: 'lc' }),
          slide('d', [title('td', 'Chorus'), text('ld', 'One')], { lyricObjectId: 'ld' }),
        ],
      },
    ]);
    expect(sectionPlan(p).map((s) => [s.label, s.slideIds])).toEqual([
      ['Chorus', ['a', 'b']],
      ['Verse 1', ['c']],
      ['Chorus', ['d']],
    ]);
  });

  it('never merges repeated sections (owner answer): each repeat stays its own section, arrangement in authoring order', () => {
    const chorus = (id: string) =>
      slide(id, [title(`t${id}`, 'Chorus'), text(`l${id}`, 'Amazing grace\nHow sweet')], {
        lyricObjectId: `l${id}`,
      });
    const p = pres(
      [
        {
          id: 'x',
          label: 'Slides',
          slides: [
            chorus('a'),
            slide('b', [title('tb', 'Verse 1'), text('lb', 'Words')], { lyricObjectId: 'lb' }),
            chorus('c'),
            slide('d', [title('td', 'Verse 2'), text('ld', 'More')], { lyricObjectId: 'ld' }),
            chorus('e'),
          ],
        },
      ],
      { arrangements: [{ id: 'arr', name: 'A', sectionIds: ['x'] }] },
    );
    let n = 0;
    const out = convertToSong(p, () => `n${++n}`);
    expect(out.sections.map((s) => [s.id, s.label, s.slides.map((x) => x.id)])).toEqual([
      ['x', 'Chorus', ['a']],
      ['n1', 'Verse 1', ['b']],
      ['n2', 'Chorus', ['c']],
      ['n3', 'Verse 2', ['d']],
      ['n4', 'Chorus', ['e']],
    ]);
    // Every id once, in authoring order: no repeat refers back to the first chorus.
    expect(out.arrangements[0]!.sectionIds).toEqual(['x', 'n1', 'n2', 'n3', 'n4']);
  });

  it('names the first section from its first slide when that one starts a label', () => {
    const p = pres([{ id: 'x', label: 'Slides', slides: [slide('a', [text('t', 'Chorus\nWords')])] }]);
    const out = convertToSong(p, () => 'n');
    expect(out.sections.map((s) => [s.id, s.label])).toEqual([['x', 'Chorus']]);
  });

  it('leaves a presentation without labels as it is, apart from its kind, and a song as it is', () => {
    const p = pres([{ id: 'x', label: 'Slides', slides: [slide('a', [text('t', 'Words')])] }]);
    const out = convertToSong(p, () => 'n');
    expect(out.sections).toEqual(p.sections);
    expect(convertToSong(out, () => 'n')).toBe(out);
    expect(convertToSlides(out).kind).toBe('slides');
    expect(convertToSlides(p)).toBe(p);
  });

  it('never throws and never loses or repeats a slide id (fuzz)', () => {
    const labels = fc.constantFrom('Chorus', 'Verse 2', 'Bridge', 'Words', '', '[Tag]', 'x'.repeat(300));
    fc.assert(
      fc.property(
        fc.array(fc.array(fc.tuple(labels, labels), { maxLength: 6 }), { minLength: 1, maxLength: 4 }),
        (secs) => {
          let k = 0;
          const p = pres(
            secs.map((sl, i) => ({
              id: `sec${i}`,
              label: `S${i}`,
              slides: sl.map(([a, b]) => {
                k++;
                return slide(`s${k}`, [text(`t${k}`, a), text(`l${k}`, `${b}\nwords`)], {
                  lyricObjectId: `l${k}`,
                });
              }),
            })),
            { arrangements: [{ id: 'arr', name: 'A', sectionIds: secs.map((_, i) => `sec${i}`) }] },
          );
          let n = 0;
          const out = convertToSong(p, () => `n${++n}`);
          const ids = (q: Presentation) => q.sections.flatMap((s) => s.slides.map((x) => x.id));
          expect(ids(out)).toEqual(ids(p));
          expect(new Set(out.sections.map((s) => s.id)).size).toBe(out.sections.length);
          for (const s of p.sections) expect(out.sections.some((x) => x.id === s.id)).toBe(true);
          expect(out.arrangements[0]!.sectionIds).toEqual(out.sections.map((s) => s.id));
        },
      ),
      { numRuns: 200 },
    );
  });
});
