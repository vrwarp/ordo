import { MOTION_SCENES, presetSpec } from '@ordo/renderer/motion/index.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { lyricSlide, type Presentation } from '@ordo/domain';
import { answer, askFor, begin, type Search, writeLiked, writeSearch } from '../src/lib/finder.ts';
import { IDEAS } from '../src/lib/ideas.ts';

/*
 * The finder's dialog (design/32 "Finding one") as it opens: the first set, its words and its buttons. What an answer
 * does is finder.test.ts, what it chooses from ideas.test.ts; the clicks and the drawing are checked in a browser
 * (e2e/generated-backgrounds.spec.ts).
 */

afterAll(() => vi.unstubAllGlobals());

type Store = Pick<Storage, 'getItem' | 'setItem'>;
/** The dialog as it opens on a page just loaded, with what `keep` puts in the browser's storage. */
async function draw(
  moving = true,
  keep: (store: Store) => void = () => {},
  song?: Presentation,
  read = true,
): Promise<string> {
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  keep(store);
  vi.stubGlobal('localStorage', store);
  vi.resetModules();
  // A static render waits for no worker: the song was read, or it is being read.
  vi.doMock('../src/lib/meaning.ts', () => ({ knownFits: () => (read ? IDEAS.map(() => 0) : undefined) }));
  const { withDefaults } = await import('../src/core/libraryStore.ts');
  const { useLibrary } = await import('../src/state/library.ts');
  const { default: BackgroundFinder } = await import('../src/views/editor/BackgroundFinder.tsx');
  // A static render reads the initial state.
  const first = useLibrary.getInitialState();
  first.data = { ...first.data, settings: withDefaults({ motion: { enabled: true, moving } }) };
  const { DeckSwatchesSource } = await import('../src/components/deckSwatches.ts');
  return renderToStaticMarkup(
    createElement(
      DeckSwatchesSource.Provider,
      { value: { presentation: song } },
      createElement(BackgroundFinder, { onPick: () => {}, onClose: () => {} }),
    ),
  );
}

/** The buttons of a group, or of the whole dialog: what each says, and its attributes. */
function buttons(html: string, group = ''): { says: string; attributes: string }[] {
  const from = group ? html.indexOf(`aria-label="${group}"`) : 0;
  const part = html.slice(from, group ? html.indexOf('</div>', from) : undefined);
  return [...part.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attributes = '', inner = '']) => ({
    says: /aria-label="([^"]*)"/.exec(attributes)?.[1] ?? inner.replace(/<[^>]*>/g, ''),
    attributes,
  }));
}

describe('the finder', () => {
  it('opens with five pictures and nothing that is not needed yet', async () => {
    const html = await draw();
    const set = buttons(html, 'These five');
    expect(set).toHaveLength(5);
    // Each named by what it is made of; the first is the one shown large.
    for (const { says } of set) expect(says).toMatch(/^[^,]+, [^,]+/);
    expect(set.map((b) => b.attributes.includes('aria-current="true"'))).toEqual([
      true,
      ...Array(4).fill(false),
    ]);
    const answers = buttons(html, 'Your answer');
    expect(answers.map((b) => b.says)).toEqual(['Skip', 'Like']);
    for (const b of answers) expect(b.attributes).toContain('aria-pressed="false"');
    expect(buttons(html, 'The ones you like')).toEqual([]);
    const about = buttons(html, 'What it is about');
    expect(about.map((b) => b.says)).toEqual(
      'Anything Cross Light Water Night Fire Wind Land Plants Church Quiet'.split(' '),
    );
    expect(about.map((b) => b.attributes.includes('aria-pressed="true"'))).toEqual([
      true,
      ...Array(10).fill(false),
    ]);
    const others = buttons(html).map((b) => b.says);
    expect(others.filter((says) => ![...set, ...answers, ...about].some((b) => b.says === says))).toEqual([
      'Close',
      'Search',
      'More like this',
      'Show five others',
      'Adjust',
      'Use this background',
    ]);
    for (const words of [
      'Find a background',
      'When peace, like a river,',
      'attendeth my way',
      'Describe what you want',
      'The ones you like stay here.',
      'Getting ready…',
    ])
      expect(html).toContain(words);
  });

  it('begins with what suits the song, under its words', async () => {
    const verse = (text: string) => ({ id: text, label: 'Verse', short: '1', slides: [lyricSlide(text)] });
    const song = (id: string, title: string, text: string) =>
      ({ id, title, kind: 'song', sections: [verse(text)] }) as unknown as Presentation;
    const pressed = (html: string) =>
      buttons(html, 'What it is about').filter((b) => b.attributes.includes('aria-pressed="true"'));
    const sea = song(
      'sea',
      'Eternal Father',
      'Whose arm hath bound\nthe restless wave,\nO hear us on the sea at night',
    );
    const html = await draw(true, undefined, sea);
    expect(pressed(html).map((b) => b.says)).toEqual(['Anything']);
    expect(html).toMatch(/aria-label="In your song"(?:(?!<\/button><\/span>).)*>Night<\/button><\/span>/);
    expect(
      buttons(html, 'What it is about')
        .map((b) => b.says)
        .slice(0, 4),
    ).toEqual(['Anything', 'Water', 'Night', 'Cross']);
    for (const words of ['Whose arm hath bound', 'the restless wave,']) expect(html).toContain(words);
    // Whichever of the five comes first, it is there for the song.
    expect(html).toMatch(/Your song speaks of the (sea|waves)\.|, for your song\.|Suits a \w+ song\./);
    expect(html).not.toContain('When peace, like a river,');
    expect(await draw(true, undefined, sea, false)).toContain('Reading the song…');

    const light = await draw(
      true,
      undefined,
      song('light', 'Immortal', 'Immortal, invisible,\nin light inaccessible'),
    );
    expect(buttons(light, 'What it is about')[1]!.says).toBe('Light');

    // A search for this song goes on; one for another does not, but is a step back.
    const steps = [answer(begin([], 1, { song: 'sea', theme: 'cross' }), 'like')];
    const again = await draw(true, (store) => writeSearch(store, steps), sea);
    expect(pressed(again).map((b) => b.says)).toEqual(['Cross']);
    expect(again).toContain('You are back where you left off.');
    const other = await draw(
      true,
      (store) => writeSearch(store, steps),
      song('fire', 'Fire', 'A flame of fire'),
    );
    expect(pressed(other).map((b) => b.says)).toEqual(['Anything']);
    expect(other).not.toContain('You are back where you left off.');
    expect(buttons(other).map((b) => b.says)).toContain('Back');
  });

  it('keeps the words that were searched for in the box', async () => {
    const s = askFor(begin([], 1), 'a lighthouse', undefined);
    const html = await draw(true, (store) => writeSearch(store, [begin([], 1), s]));
    expect(html).toContain('value="a lighthouse"');
    expect(html).toContain('<b>Lighthouse. </b>');
    // No subject is on while words are.
    expect(buttons(html, 'What it is about').filter((b) => b.attributes.includes('pressed="true"'))).toEqual(
      [],
    );
  });

  it('says that the pictures stand still where Settings has no movement', async () => {
    const html = await draw(false);
    expect(html).toContain('Movement is off in Settings, so these stand still.');
  });

  it('has the ones liked before, which do not steer the new search', async () => {
    const spec = presetSpec(MOTION_SCENES.find((s) => s.name === 'The Hill')!);
    const html = await draw(true, (store) =>
      writeLiked(store, [{ spec, still: 'data:image/jpeg;base64,AA' }]),
    );
    const liked = buttons(html, 'The ones you like');
    expect(liked).toHaveLength(1);
    expect(liked[0]!.says).toContain('Sun over a plain');
    expect(liked[0]!.attributes).toContain('data:image/jpeg;base64,AA');
    expect(liked[0]!.attributes).toContain('aria-current="false"');
    expect(html).not.toContain('The ones you like stay here.');
    const others = buttons(html).map((b) => b.says);
    expect(others).toContain('See all 1');
    expect(others).not.toContain('Back');
    expect(others).not.toContain('Start over');
  });

  it('goes on with the search of before the page was loaded, or starts over', async () => {
    const steps: Search[] = [begin([], 1)];
    for (const vote of ['like', 'skip', 'like'] as const) steps.push(answer(steps.at(-1)!, vote));
    const html = await draw(true, (store) => writeSearch(store, steps));
    const set = buttons(html, 'These five');
    expect(set.map((b) => b.attributes.includes('aria-current="true"'))).toEqual([
      ...Array(3).fill(false),
      true,
      false,
    ]);
    expect(html.match(/class="said (like|skip)"/g)).toEqual([
      'class="said like"',
      'class="said skip"',
      'class="said like"',
    ]);
    expect(html).toContain('You are back where you left off.');
    const others = buttons(html).map((b) => b.says);
    for (const says of ['Start over', 'Back', 'See all 2']) expect(others).toContain(says);

    // Without an answer there is nothing to go back to.
    const fresh = await draw(true, (store) => writeSearch(store, steps.slice(0, 1)));
    for (const words of ['Start over', 'Back<', 'See all']) expect(fresh).not.toContain(words);
  });
});
