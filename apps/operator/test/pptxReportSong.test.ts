/**
 * B4 (orchestrator default, spec-b4-songs.md §4.1 'both places'): the PowerPoint import report offers 'Convert to
 * song' too, for an imported slide deck while the song tools are on; never for a loop, a song, or with the switch off.
 * The view's own wording is pinned in pptxCard.test.ts.
 */
import type { Presentation } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PptxReport } from '../src/views/editor/PptxReport.tsx';

const slide = (id: string) => ({
  id,
  objects: [],
  pptx: { fileId: 'f', index: 0, class: 'native', version: 3 },
});
const deck = (kind: Presentation['kind'], extra: Record<string, unknown> = {}) =>
  ({
    id: 'pd',
    kind,
    source: { kind: 'pptx', native: { version: 3, slides: 1, native: 1, hybrid: 0, picture: 0 } },
    sections: [{ id: 's', label: 'Slides', short: 'S', slides: [slide('a')] }],
    arrangements: [],
    ...extra,
  }) as unknown as Presentation;
const render = (p: Presentation, o: { readOnly?: boolean; songTools?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(PptxReport, { p, readOnly: o.readOnly ?? false, songTools: o.songTools ?? true }),
  );

describe("the import report's Convert to song (B4)", () => {
  it('is offered for an imported slide deck while the song tools are on', () => {
    expect(render(deck('slides'))).toMatch(/<button[^>]*data-convert-song[^>]*>Convert to song<\/button>/);
  });
  it('is disabled while the presentation is locked', () => {
    expect(render(deck('slides'), { readOnly: true })).toMatch(
      /<button[^>]*disabled=""[^>]*data-convert-song/,
    );
  });
  it('is not offered with the switch off, for a song, for a loop or for a deck without slides', () => {
    expect(render(deck('slides'), { songTools: false })).not.toContain('data-convert-song');
    expect(render(deck('song'))).not.toContain('data-convert-song');
    expect(render(deck('loop', { loop: { defaultSlideMs: 6000 } }))).not.toContain('data-convert-song');
    const empty = deck('slides', { sections: [{ id: 's', label: 'Slides', short: 'S', slides: [] }] });
    expect(render(empty)).not.toContain('data-convert-song');
  });
});
