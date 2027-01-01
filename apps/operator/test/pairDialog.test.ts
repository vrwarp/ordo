/**
 * "Present on another computer" (`decks/guest/PairDialog.tsx`) and the button it sends people to on the room computer,
 * which has to be there for somebody who is signed in as well (`decks/NewDeckStrip.tsx`).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { PairDialog } from '../src/decks/guest/PairDialog.tsx';
import { Home } from '../src/decks/Home.tsx';
import { useLibrary } from '../src/state/library.ts';

const BUTTON = 'Open with presentation code';
// The server renderer reads a store's first state (decks-share.test.ts).
const before = { ...useLibrary.getState() };
const first = { ...useLibrary.getInitialState() };
const load = (access: unknown) => {
  useLibrary.setState({
    data: { ...first.data, presentations: [], folders: [], access } as never,
    source: 'hub',
  });
  Object.assign(useLibrary.getInitialState(), { data: useLibrary.getState().data });
};
afterEach(() => {
  Object.assign(useLibrary.getInitialState(), first);
  useLibrary.setState(before, true);
});
const home = (p: { phone?: boolean; guest?: boolean; q?: string } = {}) =>
  renderToStaticMarkup(
    createElement(Home, { phone: !!p.phone, guest: p.guest, q: p.q ?? '', onSearch: () => undefined }),
  );

describe('a presentation code', () => {
  it('can be entered from Home by whoever is signed in, with accounts and without', () => {
    for (const access of [undefined, { presentations: {}, folders: {}, media: {} }]) {
      load(access);
      for (const phone of [false, true]) {
        const html = home({ phone });
        expect(html).toMatch(new RegExp(`<a [^>]*href="#/pair"[^>]*>${BUTTON}</a>`));
        expect(html.split(BUTTON)).toHaveLength(2);
      }
    }
  });

  it('is not offered again inside Guest Decks, whose sign-in screen has the button', () => {
    load(undefined);
    expect(home({ guest: true })).not.toContain(BUTTON);
  });

  it('is asked for in the shared dialog, named by its title, in the words of that button', () => {
    const html = renderToStaticMarkup(
      createElement(PairDialog, { deckId: 'd', deckTitle: 'Placeholder title', onClose: () => undefined }),
    );
    expect(html).toContain('class="backdrop"');
    const id = /role="dialog" aria-modal="true" aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`<h3 id="${id}">Present on another computer</h3>`);
    expect(html.match(/role="dialog"/g)).toHaveLength(1);
    expect(html).toContain('data-pair-dialog');
    expect(html).toContain(`<b>${BUTTON}</b>`);
  });
});
