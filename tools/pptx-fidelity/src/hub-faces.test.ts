import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Slide } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDeck } from '@ordo/pptx-scene/test-util.ts';
import { deckFaces, HubFaces } from './hub-faces.ts';
import { zipStore } from './table-probe.ts';

const MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf';

/** `--faces hub|offers`, with Google Fonts answered here: nothing is fetched. */

const slide = (fontFamily: string) =>
  ({
    id: 's',
    objects: [
      {
        id: 't',
        type: 'text',
        text: 'a',
        box: { x: 0, y: 0, w: 100, h: 100 },
        style: { fontFamily, fontSizePx: 40 },
      },
    ],
  }) as unknown as Slide;

const css = (family: string, weight: string, style: string, file: string) =>
  `/* latin */\n@font-face { font-family: '${family}'; font-style: ${style}; font-weight: ${weight}; src: url(https://fonts.gstatic.com/s/${file}.woff2) format('woff2'); unicode-range: U+0000-00FF; }`;

let cache: string;
let asked: string[];
beforeEach(async () => {
  cache = await mkdtemp(join(tmpdir(), 'hub-faces-'));
  asked = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    if (url.includes('googleapis')) {
      const fam = new URL(url).searchParams.get('family')!;
      const [family, axes = ''] = fam.split(':');
      const italic = axes.startsWith('ital');
      const weight = axes.match(/(\d{3})$/)?.[1] ?? '400';
      return new Response(css(family!, weight, italic ? 'italic' : 'normal', `f${asked.length}`));
    }
    return new Response(`font of ${url}`);
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(cache, { recursive: true, force: true });
});

const of = (fonts: { family: string }[], family: string) => fonts.filter((f) => f.family === family);

describe('the faces an ordo hub gives', () => {
  it.skipIf(!existsSync(MONO))(
    "has the deck's embedded faces, before an offer for the same family",
    async () => {
      const parts = buildDeck({ slides: [{ shapes: '' }] });
      const edit = (k: string, from: string | RegExp, to: string) =>
        parts.set(k, new TextEncoder().encode(new TextDecoder().decode(parts.get(k)).replace(from, to)));
      edit(
        'ppt/presentation.xml',
        '<p:sldSz',
        '<p:embeddedFontLst><p:embeddedFont><p:font typeface="Lato"/><p:bold r:id="rIdF"/></p:embeddedFont></p:embeddedFontLst><p:sldSz',
      );
      edit(
        'ppt/_rels/presentation.xml.rels',
        '</Relationships>',
        '<Relationship Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font1.fntdata"/></Relationships>',
      );
      parts.set('ppt/fonts/font1.fntdata', new Uint8Array(await readFile(MONO)));
      const deck = join(cache, 'deck.pptx');
      await writeFile(deck, zipStore([...parts.entries()]));

      const embedded = await deckFaces(deck, join(cache, 'native'));
      expect(embedded).toMatchObject([{ family: 'Lato', weight: 700, style: 'normal' }]);
      const got = await new HubFaces(cache).fonts([slide('Lato')], 'offers', embedded);
      expect(of(got.fonts, 'Lato')).toEqual(embedded);
      expect(asked).toEqual([]);
    },
  );

  it('a fresh hub has no face for a family it does not bundle, and asks for nothing', async () => {
    const got = await new HubFaces(cache).fonts([slide('Lato')], 'hub');
    expect(of(got.fonts, 'Lato')).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('with the offers taken, a Google family is itself, and the next run reads it from the cache', async () => {
    const got = await new HubFaces(cache).fonts([slide('Lato')], 'offers');
    const [face] = of(got.fonts, 'Lato');
    expect(face).toBeDefined();
    expect(face).not.toHaveProperty('standIn');
    expect((await readdir(cache)).length).toBeGreaterThanOrEqual(2);
    const n = asked.length;
    await new HubFaces(cache).fonts([slide('Lato')], 'offers');
    expect(asked.length).toBe(n);
  });

  it('a tried table wins, with its italics and its scale, whatever the case of the name', async () => {
    const hub = new HubFaces(cache, {
      'My Church Sans': [
        { weight: 400, family: 'Lato', faceWeight: 400, scale: 0.95 },
        { weight: 400, family: 'Lato', faceWeight: 400, style: 'italic' },
      ],
    });
    const got = await hub.fonts([slide('my church sans')], 'offers');
    expect(of(got.fonts, 'my church sans')).toMatchObject([
      { weight: 400, style: 'normal', standIn: true, substitute: true, scale: 0.95 },
      { weight: 400, style: 'italic', standIn: true, substitute: true },
    ]);
    expect(asked[0]).toContain('Lato:wght@400');
    expect(asked.some((u) => u.includes('ital,wght@1,400'))).toBe(true);
  });

  it('a family neither Google nor a table has never leaves the machine', async () => {
    const got = await new HubFaces(cache).fonts([slide('A Private Face')], 'offers');
    expect(of(got.fonts, 'A Private Face')).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('a download that fails is a note, not the end of the run', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
    const got = await new HubFaces(cache).fonts([slide('Lato')], 'offers');
    expect(of(got.fonts, 'Lato')).toEqual([]);
    expect(got.notes.join()).toContain('HTTP 503');
  });
});
