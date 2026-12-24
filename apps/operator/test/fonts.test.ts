/**
 * Library fonts by layout (design/28 §7; services/fonts.ts createFontSync): the thumbnail worker always gets the
 * list; the page's resolver and document faces only on the regular layout, and a switch to it adds them once
 * with the last list. The regular layout behaves as before.
 */
import type { Font } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import type { Layout } from '../src/lib/layout.ts';
import { createFontSync, fontFamilies } from '../src/services/fonts.ts';

const font = (family: string, hash: string): Font =>
  ({
    id: hash,
    family,
    weight: 400,
    style: 'normal',
    file: { hash, bytes: 10, mime: 'font/ttf', path: `files/${hash}` },
  }) as unknown as Font;

function harness(start: Layout) {
  let layout = start;
  const thumbLists: number[] = [];
  const resolverLists: number[] = [];
  const faces: string[] = [];
  const sync = createFontSync({
    setThumbFonts: (f) => thumbLists.push(f.length),
    resolverSync: (f) => resolverLists.push(f.length),
    addDocumentFace: (family, url) => faces.push(`${family} ${url}`),
    layout: () => layout,
    fileUrl: (h) => `/api/v1/files/${h}`,
  });
  return {
    sync,
    thumbLists,
    resolverLists,
    faces,
    set(l: Layout) {
      layout = l;
      sync.layoutChanged(l);
    },
  };
}

describe('syncFonts', () => {
  it('regular: worker, resolver and each document face once, as before', () => {
    const h = harness('regular');
    h.sync.sync([font('A', 'a'), font('B', 'b')]);
    h.sync.sync([font('A', 'a'), font('B', 'b'), font('C', 'c')]);
    expect(h.thumbLists).toEqual([2, 3]);
    expect(h.resolverLists).toEqual([2, 3]);
    expect(h.faces).toEqual(['A /api/v1/files/a', 'B /api/v1/files/b', 'C /api/v1/files/c']);
  });

  it('compact: the worker gets the list, the page loads no face', () => {
    const h = harness('compact');
    h.sync.sync([font('A', 'a')]);
    expect(h.thumbLists).toEqual([1]);
    expect(h.resolverLists).toEqual([]);
    expect(h.faces).toEqual([]);
  });

  it('a switch to regular adds and loads each face once, with the last list', () => {
    const h = harness('compact');
    h.sync.sync([font('A', 'a')]);
    h.sync.sync([font('A', 'a'), font('B', 'b')]);
    h.set('regular');
    expect(h.resolverLists).toEqual([2]);
    expect(h.faces).toEqual(['A /api/v1/files/a', 'B /api/v1/files/b']);
    h.set('compact');
    h.set('regular');
    expect(h.faces).toHaveLength(2);
    expect(h.resolverLists).toEqual([2, 2]);
  });

  it('a switch with no list yet does nothing', () => {
    const h = harness('compact');
    h.set('regular');
    expect(h.resolverLists).toEqual([]);
    expect(h.faces).toEqual([]);
  });
});

describe('deck-embedded faces on the page (B3 embedded fonts)', () => {
  const scoped = { ...font('Calibri', 'p-calibri'), scope: 'P' } as Font;

  it('the resolver gets a scoped face with its scope; no document face is added under the family for it', () => {
    const lists: { family: string; hash: string; scope?: string }[][] = [];
    const faces: string[] = [];
    const sync = createFontSync({
      setThumbFonts: () => undefined,
      resolverSync: (f) => lists.push(f),
      addDocumentFace: (family, url) => faces.push(`${family} ${url}`),
      layout: () => 'regular',
      fileUrl: (h) => `/api/v1/files/${h}`,
    });
    sync.sync([font('Calibri', 'lib-calibri'), scoped]);
    // not before the editor opens the deck (deepen round 2: no deck's faces at sign-in)
    expect(lists).toHaveLength(1);
    expect(lists[0]!.map((f) => f.hash)).toEqual(['lib-calibri']);
    sync.scope('P');
    expect(lists[1]!.find((f) => f.hash === 'p-calibri')?.scope).toBe('P');
    expect(lists[1]!.find((f) => f.hash === 'lib-calibri')).not.toHaveProperty('scope');
    expect(faces).toEqual(['Calibri /api/v1/files/lib-calibri']);
  });

  it('a deck’s faces reach the resolver when the editor opens it, not at sign-in (B3 perf, counted)', () => {
    const counts: number[] = [];
    let layout: Layout = 'regular';
    const sync = createFontSync({
      setThumbFonts: () => undefined,
      resolverSync: (f) => counts.push(f.length),
      layout: () => layout,
      fileUrl: (h) => `/api/v1/files/${h}`,
    });
    // 10 library faces and 50 decks of 4 embedded faces
    const list: Font[] = [];
    for (let i = 0; i < 10; i++) list.push(font(`Lib ${i}`, `l${i}`));
    for (let d = 0; d < 50; d++)
      for (let i = 0; i < 4; i++) list.push({ ...font(`Deck ${i}`, `d${d}-${i}`), scope: `p${d}` } as Font);
    sync.sync(list);
    // before: 210 faces at sign-in
    expect(counts).toEqual([10]);
    sync.scope('p3');
    sync.scope('p3');
    sync.scope(undefined);
    expect(counts).toEqual([10, 14]);
    // compact: a deck opened there is remembered and added with the switch to regular
    const c: number[] = [];
    layout = 'compact';
    const phone = createFontSync({
      setThumbFonts: () => undefined,
      resolverSync: (f) => c.push(f.length),
      layout: () => layout,
      fileUrl: (h) => `/api/v1/files/${h}`,
    });
    phone.sync(list);
    phone.scope('p5');
    expect(c).toEqual([]);
    layout = 'regular';
    phone.layoutChanged('regular');
    expect(c).toEqual([14]);
  });

  it('the picker lists library families, plus the open deck’s own (and no other deck’s)', () => {
    const fonts = [font('Lato', 'lato'), { ...font('Deck Face', 'd'), scope: 'P' } as Font];
    expect(fontFamilies(fonts)).not.toContain('Deck Face');
    expect(fontFamilies(fonts, 'Q')).not.toContain('Deck Face');
    expect(fontFamilies(fonts, 'P')).toContain('Deck Face');
    expect(fontFamilies(fonts)).toContain('Lato');
  });
});

describe('font matches on the page', () => {
  const row = (family: string, hash: string, weight: number, extra: Partial<Font> = {}): Font =>
    ({ ...font(family, hash), id: `${family}${weight}${hash}`, weight, ...extra }) as Font;
  const AVENIR = [
    row('Avenir', 'geom', 400, { standIn: { family: 'Geom', weight: 300 }, unicodeRange: 'U+0-FF' }),
    row('Avenir', 'nunito', 900, { standIn: { family: 'Nunito Sans', weight: 800 } }),
  ];
  const GEORGIA = row('Georgia', 'gelasio', 400, { standIn: { family: 'Gelasio', weight: 400 } });

  function page() {
    const thumbLists: Font[][] = [];
    const lists: object[][] = [];
    const doc = new Map<string, string>();
    const ranges: (string | undefined)[] = [];
    const sync = createFontSync({
      setThumbFonts: (f) => thumbLists.push(f),
      resolverSync: (f) => lists.push(f),
      addDocumentFace: (family, url, weight, _style, key, range) => {
        doc.set(key, `${family} ${weight} ${url}`);
        ranges.push(range);
      },
      removeDocumentFace: (key) => doc.delete(key),
      layout: () => 'regular',
      fileUrl: (h) => h,
    });
    return { sync, thumbLists, lists, ranges, faces: () => [...doc.values()] };
  }

  it('the resolver is told what is a match, and the document draws the family with it', () => {
    const p = page();
    p.sync.sync([font('Geom', 'geom'), ...AVENIR, GEORGIA]);
    expect(p.lists[0]).toEqual([
      { family: 'Geom', weight: 400, style: 'normal', hash: 'geom' },
      {
        family: 'Avenir',
        weight: 400,
        style: 'normal',
        hash: 'geom',
        unicodeRange: 'U+0-FF',
        standIn: true,
        substitute: true,
      },
      { family: 'Avenir', weight: 900, style: 'normal', hash: 'nunito', standIn: true, substitute: true },
      // Gelasio has Georgia's widths.
      { family: 'Georgia', weight: 400, style: 'normal', hash: 'gelasio', standIn: true },
    ]);
    expect(p.faces()).toEqual([
      'Geom 400 geom',
      'Avenir 400 geom',
      'Avenir 900 nunito',
      'Georgia 400 gelasio',
    ]);
    expect(p.ranges).toEqual([undefined, 'U+0-FF', undefined, undefined]);
  });

  it('a removed match leaves the document and the resolver’s list; added again it is back', () => {
    const p = page();
    p.sync.sync([font('Geom', 'geom'), ...AVENIR]);
    p.sync.sync([font('Geom', 'geom')]);
    expect(p.faces()).toEqual(['Geom 400 geom']);
    expect(p.lists[1]).toHaveLength(1);
    p.sync.sync([font('Geom', 'geom'), ...AVENIR]);
    expect(p.faces()).toEqual(['Geom 400 geom', 'Avenir 400 geom', 'Avenir 900 nunito']);
  });

  it('the real font takes the match’s place everywhere, whichever is listed last', () => {
    const p = page();
    p.sync.sync(AVENIR);
    p.sync.sync([font('avenir', 'real'), ...AVENIR]);
    expect(p.faces()).toEqual(['avenir 400 real']);
    expect(p.lists[1]).toEqual([{ family: 'avenir', weight: 400, style: 'normal', hash: 'real' }]);
    expect(p.thumbLists[1]!.map((f) => f.file.hash)).toEqual(['real']);
  });

  it('an ordinary face that leaves the list stays in the document, as before', () => {
    const p = page();
    p.sync.sync([font('A', 'a'), font('B', 'b')]);
    p.sync.sync([font('A', 'a')]);
    expect(p.faces()).toEqual(['A 400 a', 'B 400 b']);
  });

  it('the picker offers no matched family as an installed one', () => {
    const fonts = [font('Lato', 'lato'), ...AVENIR, GEORGIA];
    expect(fontFamilies(fonts)).not.toContain('Avenir');
    expect(fontFamilies(fonts)).toEqual(fontFamilies([font('Lato', 'lato')]));
    expect(fontFamilies([...fonts, font('Avenir', 'real')])).toContain('Avenir');
  });
});
