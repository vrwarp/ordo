/**
 * O25: the import card and the PowerPoint report read THIS device's bake gate for the kept-whole line. Rendered here
 * in node, where there is no OffscreenCanvas and no Worker: this device cannot make pictures, as a phone cannot, so
 * both say where the pictures are made (W2). The views' own wording is pinned in pptxImportUi.test.ts.
 */
import type { Presentation } from '@ordo/domain';
import type { Job } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const JOB: Job = {
  id: 'jw',
  kind: 'pptx-native',
  state: 'done',
  progress: 1,
  log: [],
  createdAt: '',
  updatedAt: '',
  result: {
    presentationId: 'p1',
    slides: 4,
    native: 4,
    hybrid: 0,
    picture: 0,
    compact: 0,
    pending: 0,
    missingFonts: [],
    notes: [],
    whole: 3,
  },
};
vi.mock('../src/services/jobs.ts', () => ({
  useJob: (id: string | undefined) => (id === 'jw' ? JOB : undefined),
  jobResultPresentationId: () => undefined,
}));

const { PptxImportCard } = await import('../src/views/library/PptxImportCard.tsx');
const { PptxReport } = await import('../src/views/editor/PptxReport.tsx');

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const W2_ONE =
  '1 slide is very detailed and was kept whole; its image is created on a computer with Chrome or Edge';
const W2_MANY =
  '3 slides are very detailed and were kept whole; their images are created on a computer with Chrome or Edge';

const slide = (id: string, whole: boolean) => ({
  id,
  objects: [],
  pptx: { fileId: 'f', index: 0, class: 'native', version: 3 },
  ...(whole ? { prerender: { why: ['bytes'], live: [] } } : {}),
});

describe('the kept-whole line on a device that cannot make pictures (O25)', () => {
  it('the import card says where the pictures are made (W2)', () => {
    const html = renderToStaticMarkup(createElement(PptxImportCard, { id: 'jw', title: 'Sunday.pptx' }));
    expect(text(html)).toContain(W2_MANY);
  });

  it("the Presentation panel's report says where the pictures are made (W2)", () => {
    const slides = [slide('w0', true), slide('plain', false)];
    const p = {
      id: 'pw',
      kind: 'slides',
      source: {
        kind: 'pptx',
        native: { version: 3, slides: slides.length, native: slides.length, hybrid: 0, picture: 0 },
      },
      sections: [{ id: 's', label: 'Slides', short: 'S', slides }],
    } as unknown as Presentation;
    const html = renderToStaticMarkup(createElement(PptxReport, { p, readOnly: false }));
    expect(text(html)).toContain(W2_ONE);
  });
});
