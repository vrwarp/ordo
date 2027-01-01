/**
 * A page or a window of Decks that could not be loaded (decks/pages.tsx): what it says, and when its Try again may reload
 * the page. `retryOrReload` itself is in pages.test.ts.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DialogHost } from '../src/components/DialogHost.tsx';
import { PageError, SHOW_HELD_TEXT } from '../src/components/ErrorBoundary.tsx';
import { PageHost } from '../src/components/PageHost.tsx';
import { reloadSafe } from '../src/decks/pages.tsx';
import { chunk } from '../src/pages.ts';
import { startApp } from '../src/state/session.ts';

const retry = () => undefined;
const error = (p: Partial<Parameters<typeof PageError>[0]> & { route: string }) =>
  renderToStaticMarkup(createElement(PageError, { retry, ...p }));
const gone = async () => {
  const c = chunk<() => null>('./gone.tsx', async () => Promise.reject(new Error('connection reset')));
  await c.load().catch(() => undefined);
  return c;
};

describe('a page of Decks that could not be loaded', () => {
  beforeAll(() => startApp('decks'));
  afterAll(() => startApp('booth'));

  it('leads back to the decks, and points to no menu', () => {
    const edit = error({ route: 'edit' });
    expect(edit).toContain('go back to your decks');
    expect(edit).toContain('<a href="#/">Back to decks</a>');
    expect(edit).toMatch(/<button[^>]*>Try again<\/button>/);
    expect(edit).not.toContain('menu');
  });

  it('offers no way back where there is none: on the home page, a link’s page, a window', () => {
    for (const html of [
      error({ route: 'home' }),
      error({ route: 'dropoff', part: 'alone' }),
      error({ route: 'pair-dialog', part: 'window' }),
    ]) {
      expect(html).not.toContain('href');
      expect(html).not.toContain('menu');
      expect(html).toContain('Try again');
    }
    expect(error({ route: 'pair-dialog', part: 'window' })).toContain('close it');
  });

  it('held back by a show: it speaks of presenting, not of a service', () => {
    const held = error({ route: 'import', held: true });
    expect(held).toContain(SHOW_HELD_TEXT);
    expect(held).not.toContain('service');
  });

  it('a page shows its error, a window its error in a dialog with its note; while it loads a window shows nothing', async () => {
    const c = await gone();
    expect(renderToStaticMarkup(createElement(PageHost, { chunk: c, props: {}, name: 'edit' }))).toContain(
      'data-page-error="edit"',
    );
    const win = (chunk_: typeof c) =>
      renderToStaticMarkup(
        createElement(DialogHost, {
          chunk: chunk_,
          props: {},
          name: 'imports',
          title: 'Import',
          loading: null,
          onClose: retry,
          note: 'Choose them again.',
        }),
      );
    expect(win(c)).toContain('role="dialog"');
    expect(win(c)).toContain('data-page-error="imports"');
    expect(win(c)).toContain('Choose them again.');
    expect(win(chunk('./idle.tsx', async () => () => null))).toBe('');
  });
});

describe('whether Try again may reload Decks', () => {
  it('without a show, and in a practice, which goes on paused', () => {
    expect(reloadSafe('edit', {})).toBe(true);
    expect(reloadSafe('edit', { deckId: 'd', where: 'practice' })).toBe(true);
  });

  it('never on another page while a show is on', () => {
    for (const where of ['here', 'other', 'window', 'tv', 'pair'] as const)
      expect(reloadSafe('edit', { deckId: 'd', where }), where).toBe(false);
  });

  it('the presenter view: where the show goes on after a reload, and not where it would end', () => {
    for (const where of ['other', 'window', 'tv'] as const)
      expect(reloadSafe('present', { deckId: 'd', where }), where).toBe(true);
    for (const where of ['here', 'pair'] as const)
      expect(reloadSafe('present', { deckId: 'd', where }), where).toBe(false);
  });
});
