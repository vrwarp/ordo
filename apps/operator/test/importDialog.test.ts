import type { Presentation } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImportDialog } from '../src/views/editor/ImportDialog.tsx';

const p = { sections: [{ slides: [{ id: 'a' }, { id: 'b' }] }] } as unknown as Presentation;
const shown = (blocked?: string) => {
  const html = renderToStaticMarkup(
    createElement(ImportDialog, { p, slideId: 'b', blocked, onFiles: () => {}, onClose: () => {} }),
  );
  const radios = [...html.matchAll(/<input type="radio"[^>]*>/g)].map(([r]) => ({
    off: / disabled=/.test(r),
    on: / checked=/.test(r),
  }));
  return { html, radios };
};

describe('Import a deck, in the editor', () => {
  it('adds to the open deck, after the open slide, unless something else is chosen', () => {
    const { html, radios } = shown();
    expect(html).toContain('after slide 2');
    expect(radios).toEqual([
      { off: false, on: true },
      { off: false, on: false },
      { off: false, on: false },
    ]);
  });
  it('offers only a new deck where the open one may not be changed, and says why', () => {
    const { html, radios } = shown('You can only view this deck.');
    expect(html).toContain('You can only view this deck.');
    expect(radios).toEqual([
      { off: true, on: false },
      { off: true, on: false },
      { off: false, on: true },
    ]);
  });
});
