/**
 * The missing fonts of a ProPresenter import: one line per family in the job's log, `missingFonts` and
 * `googleFonts` on its result, nothing downloaded; the same in the demo's service-worker hub.
 */
import { readFileSync } from 'node:fs';
import type { Font, Presentation, TextObject } from '@ordo/domain';
import { DEFAULT_THEME, newId, standInNames } from '@ordo/domain';
import { importPro7, type Pro7FontUse, remapMediaIds } from '@ordo/importers';
import type { Job } from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GOOGLE_FONTS } from '../src/fonts/google.ts';
import { importPro7Batched, type Pro7Result } from '../src/imports.ts';
import { pro7FontReport } from '@ordo/local-hub/pro7Fonts.ts';
import { type Client, EDIT_PIN, login, song, startHub, type TestHub } from './helpers.ts';

const box = (family: string, fallbackFonts?: string[], runFamily?: string): TextObject => ({
  id: newId(),
  type: 'text',
  box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
  opacity: 1,
  text: 'Amazing grace',
  style: { ...DEFAULT_THEME.text, fontFamily: family, ...(fallbackFonts ? { fallbackFonts } : {}) },
  ...(runFamily ? { runs: [{ start: 0, end: 7, fontFamily: runFamily }] } : {}),
});
function deck(...objects: TextObject[]): Presentation {
  const sid = newId();
  return {
    ...song('Fonts'),
    id: newId(),
    sections: [{ id: sid, label: 'Verse 1', short: 'V1', slides: [{ id: newId(), objects }] }],
    arrangements: [{ id: newId(), name: 'Default', sectionIds: [sid] }],
    source: { kind: 'pro7' },
  };
}
const font = (family: string, names: string[] = [], elements = 1, presentations = 1): Pro7FontUse => ({
  family,
  names,
  elements,
  presentations,
});
const LIBERATION = ['Inter', 'Liberation Sans', 'Liberation Serif'];

describe('pro7FontReport', () => {
  it('warns once per missing family, and only notes a metric-compatible stand-in', () => {
    const r = pro7FontReport({
      fonts: [
        font('Avenir', ['Avenir-Book'], 162, 6),
        font('Times New Roman', ['TimesNewRomanPSMT'], 3, 1),
        font('Inter'),
        font('Jost', ['Jost'], 1, 1),
      ],
      presentations: [
        deck(box('Avenir', ['Liberation Sans']), box('Times New Roman', ['Gelasio', 'Liberation Serif'])),
        deck(box('Avenir', ['Liberation Sans']), box('jost')),
      ],
      library: LIBERATION,
      google: ['Jost', 'Roboto'],
    });
    expect(r.missingFonts).toEqual(['Avenir', 'Jost']);
    expect(r.googleFonts).toEqual(['Jost']);
    expect(r.log).toEqual([
      {
        level: 'warn',
        message:
          'font not available: Avenir (Avenir-Book), 162 text boxes in 6 presentations; drawn with Liberation Sans, line breaks may differ. Upload the font.',
      },
      { level: 'info', message: 'Times New Roman: drawn with Liberation Serif, same line breaks' },
      {
        level: 'warn',
        message:
          'font not available: Jost, 1 text box in 1 presentation; drawn with another font, line breaks may differ. Upload the font or download it from Google Fonts.',
      },
    ]);
  });

  it('is missing when one box of the family has no compatible stand-in, runs included', () => {
    const fonts = [font('Times New Roman')];
    const good = box('Times New Roman', ['Liberation Serif']);
    const library = LIBERATION;
    expect(pro7FontReport({ fonts, presentations: [deck(good)], library }).missingFonts).toEqual([]);
    const run = box('Inter', ['Liberation Sans'], 'Times New Roman');
    const r = pro7FontReport({ fonts, presentations: [deck(good, run)], library });
    expect(r.missingFonts).toEqual(['Times New Roman']);
    expect(r.log[0]!.message).toContain('drawn with Liberation Sans');
    // A stand-in the library does not have counts for nothing.
    expect(pro7FontReport({ fonts, presentations: [deck(good)], library: ['Inter'] }).missingFonts).toEqual([
      'Times New Roman',
    ]);
  });

  it('goes by the fallback that draws, not by a better one behind it', () => {
    // The box's list serves its runs: what draws the Times run is Helvetica's stand-in.
    const mixed = box('Helvetica', ['Liberation Sans', 'Liberation Serif'], 'Times New Roman');
    const report = (library: string[]) =>
      pro7FontReport({
        fonts: [font('Helvetica'), font('Times New Roman')],
        presentations: [deck(mixed)],
        library,
      });
    const r = report(LIBERATION);
    expect(r.missingFonts).toEqual(['Times New Roman']);
    expect(r.log.map((l) => l.message)).toEqual([
      'Helvetica: drawn with Liberation Sans, same line breaks',
      expect.stringContaining('drawn with Liberation Sans, line breaks may differ'),
    ]);
    expect(report(['Liberation Serif']).missingFonts).toEqual(['Helvetica']);
  });

  it('a family with a font match stays missing; its line says what draws it', () => {
    const matched = (family: string) => ({ avenir: 'Geom', georgia: 'Gelasio' })[family.toLowerCase()];
    const r = pro7FontReport({
      fonts: [font('Avenir', ['Avenir-Book'], 2, 1), font('Georgia'), font('Optima')],
      presentations: [deck(box('Avenir', ['Liberation Sans']), box('Georgia'), box('Optima'))],
      library: LIBERATION,
      matched,
    });
    expect(r.missingFonts).toEqual(['Avenir', 'Georgia', 'Optima']);
    expect(r.log.map((l) => l.message)).toEqual([
      'font not available: Avenir (Avenir-Book), 2 text boxes in 1 presentation; drawn with Geom, its match, line breaks may differ. Upload the font.',
      // Gelasio has Georgia's widths
      'font not available: Georgia, 1 text box in 1 presentation; drawn with Gelasio, its match, same line breaks. Upload the font.',
      'font not available: Optima, 1 text box in 1 presentation; drawn with another font, line breaks may differ. Upload the font.',
    ]);
  });

  it('Bebas Neue is offered from Google Fonts, not drawn with the match of Bebas Neue Book', () => {
    const rows = [
      { family: 'Bebas Neue Book', weight: 400, standIn: { family: 'Bebas Neue Book', weight: 400 } },
    ];
    const r = pro7FontReport({
      fonts: [font('Bebas Neue', ['BebasNeueBook'], 8)],
      presentations: [deck(box('Bebas Neue', ['Liberation Sans']))],
      library: LIBERATION,
      google: GOOGLE_FONTS.map((f) => f.family),
      matched: (family) => standInNames(rows, family)[0],
    });
    expect(r).toMatchObject({ missingFonts: ['Bebas Neue'], googleFonts: ['Bebas Neue'] });
    expect(r.log.map((l) => l.message)).toEqual([
      expect.stringMatching(
        /^font not available: Bebas Neue \(BebasNeueBook\), .* download it from Google Fonts\.$/,
      ),
    ]);
  });

  it('cleans names, ignores case, and bounds the lists', () => {
    const r = pro7FontReport({
      fonts: [
        font('Evil\n[error] forged', ['a\u0000b', 'c', 'd', 'e', 'f'], 9),
        font('INTER'),
        font('serif'),
        font('\u0001'),
        ...Array.from({ length: 300 }, (_, i) => font(`F${i}`)),
      ],
      presentations: [],
      library: ['inter'],
    });
    expect(r.missingFonts).toHaveLength(20);
    expect(r.missingFontsMore).toBe(281);
    expect(r.missingFonts[0]).toBe('Evil [error] forged');
    expect(r.log[0]!.message).toContain('Evil [error] forged (a b, c, d and 2 more), 9 text boxes');
    // biome-ignore lint/suspicious/noControlCharactersInRegex: none may be left
    for (const l of r.log) expect(l.message).not.toMatch(/[\u0000-\u001f]/);
  });

  it('reads what the importer really reports', async () => {
    const dir = new URL('../../../packages/importers/test-fixtures/pro7/', import.meta.url);
    const name = 'Rock Of Ages (Toplady).pro';
    const r = importPro7(
      new Map([[name, new Uint8Array(readFileSync(new URL(encodeURIComponent(name), dir)))]]),
    );
    expect(r.fonts.length).toBeGreaterThan(0);
    const none = pro7FontReport({ fonts: r.fonts, presentations: r.presentations, library: [] });
    expect(none.missingFonts.map((f) => f.toLowerCase())).toEqual(r.fonts.map((f) => f.family.toLowerCase()));
    const all = pro7FontReport({ ...r, library: r.fonts.map((f) => f.family) });
    expect(all).toEqual({ missingFonts: [], missingFontsMore: 0, googleFonts: [], log: [] });
  });
});

const empty = (o: Partial<Pro7Result> = {}): Pro7Result => ({
  presentations: [],
  playlists: [],
  media: [],
  log: [{ level: 'info', message: 'proto' }],
  protoVersion: 'test',
  ...o,
});

describe('importPro7Batched', () => {
  const files = () => new Map(['a.pro', 'b.pro', 'c.pro'].map((k) => [k, new Uint8Array([1])]));
  it('merges the families of every batch', async () => {
    const r = await importPro7Batched(files(), {
      batch: 1,
      run: async (_f, o) =>
        o.phase === 'playlists' ? empty() : empty({ fonts: [font('Avenir', ['Avenir-Book'], 5)] }),
    });
    expect(r.fonts).toEqual([font('Avenir', ['Avenir-Book'], 15, 3)]);
  });
  it('keeps which media are backgrounds, whichever batch says so', async () => {
    let n = 0;
    const r = await importPro7Batched(files(), {
      batch: 1,
      run: async () => empty({ media: [{ key: 'k', path: 'bg.mp4', background: n++ === 1 }] }),
    });
    expect(r.media).toEqual([{ key: 'k', path: 'bg.mp4', background: true }]);
  });
  it('says nothing for an importer that reports no families', async () => {
    expect((await importPro7Batched(files(), { batch: 1, run: async () => empty() })).fonts).toBeUndefined();
  });
});

describe('the pro7-import job', () => {
  let hub: TestHub;
  let ed: Client;
  let fonts: Pro7FontUse[] | undefined;
  const presentation = {
    ...deck(box('Avenir', ['Liberation Sans']), box('Times New Roman', ['Liberation Serif']), box('Jost')),
    id: 'pro7-fonts',
  };
  const fetched: string[] = [];
  const add = (family: string) =>
    hub.lib.fonts.upsertFont({
      family,
      weight: 400,
      style: 'normal',
      file: { hash: 'a'.repeat(64), bytes: 3, mime: 'font/ttf', path: `fonts/${'a'.repeat(64)}.ttf` },
      source: 'upload',
    });
  const run = async () => {
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array([1, 2, 3])]), 'Song.pro');
    const res = await ed.fetch('/import/pro7', { method: 'POST', body: fd });
    const { id } = (await res.json()) as Job;
    await hub.jobs.idle();
    return ed.json<Job>(`/jobs/${id}`);
  };
  beforeAll(async () => {
    hub = await startHub({
      fetch: async (url) => {
        fetched.push(String(url));
        throw new Error('offline');
      },
      importers: {
        importPro7: () => empty({ presentations: [presentation], ...(fonts ? { fonts } : {}) }),
        remapMediaIds,
      },
    });
    ed = await login(hub.url, EDIT_PIN);
    for (const f of LIBERATION) add(f);
  });
  afterAll(() => hub.cleanup());

  it('reports the missing families, downloads nothing, and clears once the font is there', async () => {
    fonts = [
      font('Avenir', ['Avenir-Book'], 1),
      font('Times New Roman', ['TimesNewRomanPSMT']),
      font('Jost', ['Jost-Regular']),
    ];
    const first = await run();
    expect(first.state).toBe('done');
    expect(first.result).toMatchObject({ missingFonts: ['Avenir', 'Jost'], googleFonts: ['Jost'] });
    const log = first.log.join('\n');
    expect(log.match(/\[warn\] font not available: Avenir \(Avenir-Book\)/g)).toHaveLength(1);
    expect(log).toContain('[info] Times New Roman: drawn with Liberation Serif, same line breaks');
    expect(fetched).toEqual([]);
    expect(hub.jobs.list().some((j) => j.kind === 'font-google')).toBe(false);

    // its match draws Avenir: still missing, and the log says so
    hub.lib.fonts.replaceStandIns('Avenir', [
      {
        family: 'Avenir',
        weight: 400,
        style: 'normal',
        file: { hash: 'e'.repeat(64), bytes: 3, mime: 'font/woff2', path: `fonts/${'e'.repeat(64)}.woff2` },
        source: 'google',
        standIn: { family: 'Geom', weight: 300 },
      },
    ]);
    const matched = await run();
    expect(matched.result).toMatchObject({ missingFonts: ['Avenir', 'Jost'] });
    expect(matched.log.join('\n')).toMatch(
      /not available: Avenir .*; drawn with Geom, its match, line breaks/,
    );
    // the font itself, from ordo's own copy: nothing to upload and no other line breaks
    const own = pro7FontReport({
      fonts: [{ family: 'TeX Gyre Adventor', names: [], elements: 2, presentations: 1 }],
      presentations: [],
      library: ['Inter'],
      matched: () => 'TeX Gyre Adventor',
    });
    expect(own.missingFonts).toEqual(['TeX Gyre Adventor']);
    expect(own.log).toEqual([
      { level: 'info', message: 'TeX Gyre Adventor: drawn with the copy that comes with ordo' },
    ]);

    add('Avenir');
    add('Jost');
    const again = await run();
    expect(again.result).toMatchObject({ presentations: 1, missingFonts: [], googleFonts: [] });
    expect(again.log.join('\n')).not.toContain('font not available');
  });

  it('leaves the fields out when the importer reports no families', async () => {
    fonts = undefined;
    const done = await run();
    expect(done.state).toBe('done');
    expect(done.result).not.toHaveProperty('missingFonts');
    expect(done.result).not.toHaveProperty('googleFonts');
  });
});

// The demo's storage is IndexedDB, which Node has not: kept in memory here.
vi.mock('../../demo/src/store.ts', () => {
  const docs = new Map<string, unknown>();
  const blobs = new Map<string, Blob>();
  return {
    getDoc: async (k: string) => docs.get(k),
    putDoc: async (k: string, v: unknown) => void docs.set(k, v),
    getFile: async (h: string) => blobs.get(h),
    putFile: async (h: string, b: Blob) => void blobs.set(h, b),
    deleteFile: async (h: string) => void blobs.delete(h),
    clearAll: async () => docs.clear(),
  };
});
vi.mock('@ordo/importers', async (original) => ({
  ...(await original<typeof import('@ordo/importers')>()),
  importPro7: () =>
    empty({
      presentations: [deck(box('Avenir', ['Liberation Sans']), box('Jost'))],
      fonts: [font('Avenir', ['Avenir-Book'], 2), font('Jost')],
    }),
}));

describe("the demo's service-worker hub", () => {
  it('reports the same fonts, and offers no download it cannot do', async () => {
    const { handle, setScope } = await import('../../demo/src/hub.ts');
    setScope('https://demo.invalid/');
    const snapshot = {
      fonts: [{ family: 'Liberation Sans' }, { family: 'Jost', scope: 'another-deck' }] as Font[],
      media: [],
      presentations: [],
      playlists: [],
      settings: { general: {} },
    };
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ snapshot, files: [] })));
    try {
      const body = new FormData();
      body.append('file', new File([new Uint8Array([1])], 'Song.pro'));
      const r = await handle(
        new Request('https://demo.invalid/ordo/api/v1/import/pro7', { method: 'POST', body }),
      );
      expect(r.status).toBe(202);
      const job = (await r.json()) as Job;
      expect(job.error).toBeUndefined();
      expect(job.result).toMatchObject({ missingFonts: ['Avenir', 'Jost'], googleFonts: [] });
      expect(job.log.join('\n')).toContain(
        '[warn] font not available: Avenir (Avenir-Book), 2 text boxes in 1 presentation; drawn with Liberation Sans',
      );
      // no font matches either: it says so by leaving the capability out
      const caps = await handle(new Request('https://demo.invalid/ordo/api/v1/capabilities'));
      expect(await caps.json()).not.toHaveProperty('fontMatches');
      const ask = await handle(
        new Request('https://demo.invalid/ordo/api/v1/fonts/matches', {
          method: 'POST',
          body: JSON.stringify({ families: ['Avenir'] }),
        }),
      );
      expect(ask.ok).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
