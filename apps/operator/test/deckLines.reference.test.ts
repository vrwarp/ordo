import { type Presentation, Presentation as PresentationSchema, type Slide } from '@ordo/domain';
import { importPro7 } from '@ordo/importers';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { isCredits } from '../src/views/editor/ops/deckLines.ts';
import { setSongLines, songAt, songSlides } from '../src/views/editor/ops/deckSongs.ts';

/**
 * "Lines per slide" over the songs of real churches (`reference/propresenter`), each put into a deck in its own look. Once 44
 * of these 78 songs refused, most of them for the names ProPresenter gives its slides.
 */
const ROOT = fileURLToPath(new URL('../../../reference/propresenter/files/', import.meta.url));

/** The sections that stay as they are, and why. All but the first two are files made to try ProPresenter out. */
const STAY = {
  'Come Thou Fount': ['V3 background'],
  'Forever Reign': ['C1b background'],
  'Builds and Transitions Showcase': ['B&T shape'],
  'Kids — Countdown Game': ['CO text'],
  'Kids — God Made the World': ['CR shape'],
  'Layered Overlap Stress': ['LA shape'],
  'Sermon Notes — Dense': ['DN unsure'],
  'Shapes Showcase': ['SH shape'],
  'Text Effects Showcase': ['TE text'],
  'Timers, Props and Media Actions': ['AC text'],
};
const TWO_LANGUAGES = ['Firm Foundation (He Won’t)', 'Is He Worthy', 'Psalm 66 (You Are Great)'].map((t) =>
  t.replace('’', "'"),
);
/** What is on every slide of some songs, beside the words. */
const STILL = /^(Anderson \+|John 3:16$|Second line builds in|Overlapping caption)/;

const slidesIn = (p: Presentation): Slide[] => p.sections.flatMap((s) => s.slides);
const texts = (s: Slide): string[][] =>
  s.objects.flatMap((o) =>
    o.type === 'text' && !isCredits(o) ? [o.text.split('\n').filter((l) => l.trim() && !STILL.test(l))] : [],
  );
const sung = (p: Presentation) =>
  songAt(p, slidesIn(p)[0]!.id)!.song.parts.map(
    (x) =>
      `${x.code}: ${x.slides
        .flatMap((s) => texts(s).flat())
        .sort()
        .join('/')}`,
  );

describe('the reference songs', () => {
  const songs: { title: string; deck: Presentation; use: string }[] = [];
  beforeAll(() => {
    const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.pro'))
      .sort();
    const { presentations } = importPro7(
      new Map(files.map((f) => [f, new Uint8Array(readFileSync(join(ROOT, f)))])),
      {
        keep: true,
      },
    );
    for (const song of presentations) {
      if (song.kind !== 'song') continue;
      const deck = PresentationSchema.parse({
        id: 'deck',
        title: 'Deck',
        kind: 'slides',
        meta: { tags: [] },
        sections: [
          { id: 's', label: 'Slides', short: 'S', slides: songSlides(song, song, { look: 'song' }) },
        ],
      });
      const use = slidesIn(deck)[0]?.song?.use;
      if (use) songs.push({ title: song.title, deck, use });
    }
  });

  it('take four lines on a slide, all but these sections', () => {
    expect(songs).toHaveLength(78);
    const stay = songs.flatMap(({ title, deck, use }) => {
      const { left } = setSongLines(deck, use, 4);
      return left.length ? [[title, left.map((x) => `${x.code} ${x.why}`)]] : [];
    });
    expect(Object.fromEntries(stay)).toEqual(STAY);
  });

  it('lose no word and repeat none, at 4, 1 and 2 lines', () => {
    for (const { title, deck, use } of songs) {
      const words = sung(deck);
      let p = deck;
      for (const n of [4, 1, 2]) {
        p = setSongLines(p, use, n, { anyway: true }).p;
        expect(sung(p), `${title} at ${n}`).toEqual(words);
      }
    }
  });

  it('keep both languages together', () => {
    const inBoth = (s: Slide) => texts(s).filter((x) => x.length);
    /** "line = its translation", for the slides with as many lines of one as of the other. */
    const pairs = (p: Presentation) =>
      slidesIn(p).flatMap((s) => {
        const [a = [], b = []] = inBoth(s);
        return a.length === b.length ? a.map((line, i) => `${line} = ${b[i]}`) : [];
      });
    for (const title of TWO_LANGUAGES) {
      const both = songs.find(
        (x) => x.title === title && slidesIn(x.deck).some((s) => inBoth(s).length === 2),
      )!;
      const four = setSongLines(both.deck, both.use, 4);
      const one = setSongLines(four.p, both.use, 1);
      expect([four.left, one.left], title).toEqual([[], []]);
      expect(slidesIn(four.p).length, title).toBeLessThan(slidesIn(both.deck).length);
      expect(pairs(both.deck).length, title).toBeGreaterThan(10);
      for (const p of [four.p, one.p]) expect(pairs(p), title).toEqual(pairs(both.deck));
    }
  });
});
