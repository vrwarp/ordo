import { MOTION_SCENES, presetSpec } from '@ordo/renderer/motion/index.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { answer, begin, type Search, writeLiked, writeSearch } from '../src/lib/finder.ts';

/*
 * The finder's dialog (design/32 "Finding one") as it opens: the first set, its words and its buttons. What an answer
 * does is finder.test.ts, what it teaches explore.test.ts; the clicks and the drawing are checked in a browser
 * (e2e/generated-backgrounds.spec.ts).
 */

afterAll(() => vi.unstubAllGlobals());

type Store = Pick<Storage, 'getItem' | 'setItem'>;
/** The dialog as it opens on a page just loaded, with what `keep` puts in the browser's storage. */
async function draw(moving = true, keep: (store: Store) => void = () => {}): Promise<string> {
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  keep(store);
  vi.stubGlobal('localStorage', store);
  vi.resetModules();
  const { withDefaults } = await import('../src/core/libraryStore.ts');
  const { useLibrary } = await import('../src/state/library.ts');
  const { default: BackgroundFinder } = await import('../src/views/editor/BackgroundFinder.tsx');
  // A static render reads the initial state.
  const first = useLibrary.getInitialState();
  first.data = { ...first.data, settings: withDefaults({ motion: { enabled: true, moving } }) };
  return renderToStaticMarkup(createElement(BackgroundFinder, { onPick: () => {}, onClose: () => {} }));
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
    expect(answers.map((b) => b.says)).toEqual(['Less like this', 'More like this']);
    for (const b of answers) expect(b.attributes).toContain('aria-pressed="false"');
    expect(buttons(html, 'The ones you like')).toEqual([]);
    const others = buttons(html).map((b) => b.says);
    expect(others.filter((says) => ![...set, ...answers].some((b) => b.says === says))).toEqual([
      'Close',
      'Next five',
      'Adjust',
      'Use this background',
    ]);
    for (const words of [
      'Find a background',
      'When peace, like a river,',
      'attendeth my way',
      'Your answers shape the next five.',
      'The ones you like stay here.',
      'Getting ready…',
    ])
      expect(html).toContain(words);
  });

  it('says that the pictures stand still where Settings has no movement', async () => {
    const html = await draw(false);
    expect(html).toContain('Movement is off in Settings, so these stand still.');
    expect(html).not.toContain('Your answers shape the next five.');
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
    expect(html).toContain('Your answers shape the next five.');
    const others = buttons(html).map((b) => b.says);
    expect(others).toContain('See all 1');
    expect(others).not.toContain('Back');
    expect(others).not.toContain('Start over');
  });

  it('goes on with the search of before the page was loaded, or starts over', async () => {
    const steps: Search[] = [begin([], 1)];
    for (const vote of ['more', 'less', 'more'] as const) steps.push(answer(steps.at(-1)!, vote));
    const html = await draw(true, (store) => writeSearch(store, steps));
    const set = buttons(html, 'These five');
    expect(set.map((b) => b.attributes.includes('aria-current="true"'))).toEqual([
      ...Array(3).fill(false),
      true,
      false,
    ]);
    expect(html.match(/class="said (more|less)"/g)).toEqual([
      'class="said more"',
      'class="said less"',
      'class="said more"',
    ]);
    expect(html).toContain('You are back where you left off.');
    const others = buttons(html).map((b) => b.says);
    for (const says of ['Start over', 'Back', 'See all 2']) expect(others).toContain(says);

    // Without an answer there is nothing to go back to.
    const fresh = await draw(true, (store) => writeSearch(store, steps.slice(0, 1)));
    expect(fresh).toContain('Your answers shape the next five.');
    for (const words of ['Start over', 'Back<', 'See all']) expect(fresh).not.toContain(words);
  });
});
