/** The missing fonts on a ProPresenter import's card: what is read from the job, and what each row offers. */
import type { Job } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readPro7Fonts, readPro7FontsMore } from '../src/lib/pptxImport.ts';
import { MissingFonts } from '../src/views/library/FontMatchRows.tsx';
import {
  FamilyRowView,
  ImportMissingFonts,
  Pro7MissingFonts,
} from '../src/views/library/Pro7MissingFonts.tsx';

const job = (result: unknown, kind = 'pro7-import'): Pick<Job, 'kind' | 'result'> => ({ kind, result });

describe('readPro7Fonts', () => {
  it('reads the families and which of them Google Fonts has', () => {
    expect(readPro7Fonts(job({ missingFonts: ['Avenir', 'jost'], googleFonts: ['Jost', 'Roboto'] }))).toEqual(
      [{ family: 'Avenir' }, { family: 'jost', google: 'Jost' }],
    );
  });
  it('is empty for an older hub, another job and a malformed result', () => {
    expect(readPro7Fonts(undefined)).toEqual([]);
    expect(readPro7Fonts(job(undefined))).toEqual([]);
    expect(readPro7Fonts(job({ presentations: 3 }))).toEqual([]);
    expect(readPro7Fonts(job({ missingFonts: 'Avenir', googleFonts: 3 }))).toEqual([]);
    expect(readPro7Fonts(job({ missingFonts: ['Avenir'] }, 'pptx-native'))).toEqual([]);
    // A download is never offered for a family that is not missing.
    expect(readPro7Fonts(job({ googleFonts: ['Jost'] }))).toEqual([]);
  });
  it('reads how many more the log names', () => {
    expect(readPro7FontsMore(job({ missingFonts: ['Avenir'], missingFontsMore: 4 }))).toBe(4);
    for (const n of [undefined, -1, '4', Number.NaN])
      expect(readPro7FontsMore(job({ missingFontsMore: n }))).toBe(0);
    expect(readPro7FontsMore(job({ missingFontsMore: 4 }, 'pptx-native'))).toBe(0);
    expect(readPro7FontsMore(undefined)).toBe(0);
  });
  it('cleans, de-duplicates and bounds the names', () => {
    const r = readPro7Fonts(
      job({
        missingFonts: ['A\nB', 'a b', 7, 'x'.repeat(200), ...Array.from({ length: 50 }, (_, i) => `F${i}`)],
      }),
    );
    expect(r[0]).toEqual({ family: 'A B' });
    expect(r[1]!.family).toHaveLength(100);
    expect(r.length).toBeLessThanOrEqual(20);
  });
});

describe('the card', () => {
  const card = (fonts: Parameters<typeof Pro7MissingFonts>[0]['fonts']) =>
    renderToStaticMarkup(createElement(Pro7MissingFonts, { fonts }));

  it('offers the upload for every family and the download only where Google Fonts has it', () => {
    const html = card([{ family: 'Avenir' }, { family: 'jost', google: 'Jost' }]);
    expect(html).toContain('Upload Avenir for exact line breaks.');
    expect(html).toContain('Upload jost for exact line breaks.');
    expect(html).toContain('href="#/library/fonts"');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Download jost from Google Fonts"');
  });
  it('says when there are more than it lists', () => {
    const more = (n: number) =>
      renderToStaticMarkup(createElement(Pro7MissingFonts, { fonts: [{ family: 'Avenir' }], more: n }));
    expect(more(4)).toContain('…and 4 more fonts, named in the import log.');
    expect(more(1)).toContain('…and 1 more font, named');
    expect(more(0)).not.toContain('import log');
  });
  it('shows nothing without missing fonts, and keeps the PowerPoint card a plain list', () => {
    expect(card([])).toBe('');
    const pptx = renderToStaticMarkup(createElement(MissingFonts, { families: ['Tahoma'] }));
    expect(pptx).toContain('Upload Tahoma for exact line breaks.');
    expect(pptx).not.toContain('<button');
  });

  it('offers the download beside the PowerPoint report’s own words, where the hub says Google Fonts has it', () => {
    const report = (google?: Record<string, string | null>) =>
      renderToStaticMarkup(
        createElement(ImportMissingFonts, { families: ['Oswald', 'Tahoma'], plain: (f) => f, google }),
      );
    const html = report({ oswald: 'Oswald', tahoma: null });
    expect(html).toContain('aria-label="Download Oswald from Google Fonts"');
    expect(html).toContain('<span role="status">Tahoma</span>');
    expect(html.match(/<button/g)).toHaveLength(1);
    // Before the hub has answered: the upload alone.
    expect(report()).not.toContain('<button');
  });

  const row = (o: Partial<Parameters<typeof FamilyRowView>[0]>) =>
    renderToStaticMarkup(
      createElement(FamilyRowView, { family: 'Jost', state: 'missing', onDownload: () => undefined, ...o }),
    );
  it('says that a download runs, failed or ended', () => {
    // Not `disabled`, which would drop the keyboard's focus: the button says so and does nothing.
    expect(row({ state: 'downloading' })).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Downloading…/);
    expect(row({ state: 'downloading' })).not.toMatch(/ disabled=/);
    const failed = row({ error: 'HTTP 404' });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('Could not download Jost: HTTP 404');
    expect(failed).toMatch(/<button(?![^>]*disabled)[^>]*>Download</);
    const added = row({ state: 'added' });
    expect(added).toContain('Jost is on the hub now.');
    expect(added).not.toContain('<button');
  });
});
