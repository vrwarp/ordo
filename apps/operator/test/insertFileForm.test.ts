/**
 * Deepen round 1 (I, design-editor-tools §2.5): on a slide kept as a file the insert entries are disabled with a
 * visible one-line reason, not only a tooltip (a tooltip never shows on touch, and the draft put the reason only
 * in `title`). The island shows the line beside its entries; the coarse toolbar's Add is disabled with the same
 * line (the draft left Add enabled there, and every tile in its panel did nothing). Under the lock or with no
 * slide no line is added (the lock has its own banner). Red first.
 */
import { DEFAULT_THEME } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { toolsOf } from '../src/views/editor/editorTools.ts';
import { InsertIsland, InsertReason } from '../src/views/editor/InsertIsland.tsx';
import { FILE_FORM_INSERT_REASON, insertBlocked } from '../src/views/editor/insertKinds.ts';

const ON = toolsOf({ insert: true, wordart: true, shapes: true, effects: true });
const noop = () => {};
const island = (blocked: string | undefined) =>
  renderToStaticMarkup(
    createElement(InsertIsland, {
      tools: ON,
      theme: DEFAULT_THEME,
      blocked,
      initialFold: { shown: 99, more: false },
      onAction: noop,
      onInsert: noop,
      onBackground: noop,
    }),
  );

describe('a slide kept as a file', () => {
  const fileSlide = { prerender: { file: { id: 'f' } } } as never;
  it('insertBlocked names it', () => {
    expect(insertBlocked({ readOnly: false, slide: fileSlide })).toBe(FILE_FORM_INSERT_REASON);
  });
  it('the island shows the reason as a visible line', () => {
    const html = island(FILE_FORM_INSERT_REASON);
    expect(html).toContain('data-insert-reason');
    expect(html).toMatch(new RegExp(`<[^>]*data-insert-reason[^>]*>${FILE_FORM_INSERT_REASON}<`));
  });
  it('no line under the lock, with no slide, or when inserting is possible', () => {
    for (const why of [
      undefined,
      insertBlocked({ readOnly: true, slide: fileSlide }),
      'Choose a slide first',
    ])
      expect(island(why)).not.toContain('data-insert-reason');
  });
  it('InsertReason renders the line for the file reason only', () => {
    expect(renderToStaticMarkup(createElement(InsertReason, { why: FILE_FORM_INSERT_REASON }))).toContain(
      FILE_FORM_INSERT_REASON,
    );
    expect(renderToStaticMarkup(createElement(InsertReason, { why: 'Choose a slide first' }))).toBe('');
  });
});
