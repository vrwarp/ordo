/**
 * 0.16.0 SO-3 deepen: the editor's slide panel shows a slide's kept ProPresenter label and hot key, read only (they
 * come from the import; `PRO7_KEEP_ON` stores them). A slide without either shows nothing (0.15.0's panel).
 */
import type { Slide } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SlideLabelField } from '../src/views/editor/SlideLabelField.tsx';

const slide = (extra: Partial<Slide>) => ({ id: 's1', objects: [], ...extra }) as unknown as Slide;
const html = (s: Slide) => renderToStaticMarkup(createElement(SlideLabelField, { slide: s }));

describe('slide label field (SO-3)', () => {
  it('shows the label read only', () => {
    const out = html(slide({ label: 'Chorus 2' }));
    expect(out).toContain('value="Chorus 2"');
    expect(out).toContain('readOnly=""');
    expect(out).toContain('data-slide-label');
  });
  it('shows the hot key beside it', () => {
    const out = html(slide({ label: 'Bridge', hotKey: 'Shift+B' }));
    expect(out).toContain('Shift+B');
    expect(out).toContain('data-slide-hotkey');
  });
  it('a hot key without a label still shows', () => {
    expect(html(slide({ hotKey: 'F' }))).toContain('data-slide-hotkey');
  });
  it('nothing for a slide with neither', () => {
    expect(html(slide({}))).toBe('');
  });
});
