/**
 * The precache sets (src/sw/sets.ts; design/28 §3.1): `all` is today's list; `compact` is the entry's static
 * closure, the compact lazy modules' closures, the compact workers with the files they load, and every file that
 * is not script, on a fake Rollup bundle.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allFiles, boothFiles, compactFiles, laterFiles, type SetBundle } from '../src/sw/sets.ts';
import { COMPACT_LAZY, COMPACT_START } from '../src/pageSets.ts';

const ROOT = '/repo/apps/operator';
const chunk = (fileName: string, imports: string[], o: { entry?: boolean; facade?: string } = {}) => ({
  type: 'chunk' as const,
  fileName,
  isEntry: !!o.entry,
  isDynamicEntry: !o.entry && !!o.facade,
  facadeModuleId: o.facade ? `${ROOT}/${o.facade}` : null,
  imports,
});
const asset = (fileName: string, source = '') => ({ type: 'asset' as const, fileName, source });

const bundle: SetBundle = {
  'index.html': asset('index.html'),
  'assets/index.css': asset('assets/index.css'),
  'assets/index.js': chunk('assets/index.js', ['assets/shared.js'], { entry: true, facade: 'index.html' }),
  'assets/index.js.map': asset('assets/index.js.map'),
  'assets/shared.js': chunk('assets/shared.js', []),
  'assets/PlaylistsView.js': chunk('assets/PlaylistsView.js', ['assets/arr.js', 'assets/shared.js'], {
    facade: 'src/views/playlists/PlaylistsView.tsx',
  }),
  'assets/arr.js': chunk('assets/arr.js', []),
  'assets/PreviewsView.js': chunk('assets/PreviewsView.js', ['assets/look.js'], {
    facade: 'src/views/editor/PreviewsView.tsx',
  }),
  'assets/look.js': chunk('assets/look.js', []),
  'assets/EditorView.js': chunk('assets/EditorView.js', ['assets/konva.js', 'assets/look.js'], {
    facade: 'src/views/editor/EditorView.tsx',
  }),
  'assets/konva.js': chunk('assets/konva.js', []),
  'assets/LiveView.js': chunk('assets/LiveView.js', [], { facade: 'src/views/live/LiveView.tsx' }),
  'assets/core.worker-aaaa1111.js': asset('assets/core.worker-aaaa1111.js', 'self.onmessage=()=>{}'),
  'assets/thumb.worker-bbbb2222.js': asset(
    'assets/thumb.worker-bbbb2222.js',
    'const t=()=>import("./table-cccc3333.js");',
  ),
  'assets/table-cccc3333.js': asset('assets/table-cccc3333.js', ''),
  'assets/import.worker-dddd4444.js': asset('assets/import.worker-dddd4444.js', ''),
};

describe('precache sets', () => {
  it('leave the finder’s model for its first use, and nothing else', () => {
    const model = ['tern_engine_bg-CBXvD3yb.wasm', 'ideaVectors-DiiAYaHU.bin', 'meaning.worker-AuID6sr5.js'];
    const more = { ...bundle };
    for (const f of [...model, 'other_bg-CBXvD3yb.wasm'])
      Object.assign(more, { [`assets/${f}`]: asset(`assets/${f}`) });
    expect(laterFiles(more)).toEqual([...model.map((f) => `assets/${f}`)].sort());
    const all = allFiles(more);
    expect(all).toEqual([...allFiles(bundle), 'assets/other_bg-CBXvD3yb.wasm'].sort());
    expect(boothFiles(more)).toEqual(all);
    for (const f of model) expect(compactFiles(more, { root: ROOT })).not.toContain(`assets/${f}`);
  });

  it('all: every file but maps and the worker itself, as before', () => {
    expect(allFiles(bundle)).toEqual(
      Object.keys(bundle)
        .filter((f) => !f.endsWith('.map'))
        .sort(),
    );
    expect(allFiles({ 'assets/a.js': chunk('assets/a.js', [], { entry: true }) })).toEqual([
      'assets/a.js',
      'index.html',
    ]);
  });

  it('booth: every file as before, without what only the page of Decks leads to (design/31)', () => {
    expect(boothFiles(bundle)).toEqual(allFiles(bundle));
    const own = {
      'decks.html': asset('decks.html'),
      'assets/decks-a.css': asset('assets/decks-a.css'),
      'assets/decks.js': {
        ...chunk('assets/decks.js', ['assets/shared.js'], { entry: true, facade: 'decks.html' }),
        dynamicImports: ['assets/EditorView.js', 'assets/print.js'],
      },
      'assets/print.js': chunk('assets/print.js', ['assets/zip.js'], { facade: 'src/decks/PrintPage.tsx' }),
      'assets/zip.js': chunk('assets/zip.js', []),
    };
    const index = {
      ...chunk('assets/index.js', ['assets/shared.js'], { entry: true, facade: 'index.html' }),
      dynamicImports: ['assets/EditorView.js'],
    };
    const both: SetBundle = { ...bundle, ...own, 'assets/index.js': index };
    expect(boothFiles(both)).toEqual(allFiles(bundle));
    expect(allFiles(both)).toEqual(expect.arrayContaining(Object.keys(own)));
  });

  it('compact: the entry, the compact lazy modules, their imports, the compact workers and the rest', () => {
    const lazy = ['src/views/playlists/PlaylistsView.tsx', 'src/views/editor/PreviewsView.tsx'];
    expect(compactFiles(bundle, { root: ROOT, start: [], lazy })).toEqual(
      [
        'index.html',
        'assets/index.css',
        'assets/index.js',
        'assets/shared.js',
        'assets/PlaylistsView.js',
        'assets/arr.js',
        'assets/PreviewsView.js',
        'assets/look.js',
        'assets/core.worker-aaaa1111.js',
        'assets/thumb.worker-bbbb2222.js',
        'assets/table-cccc3333.js',
      ].sort(),
    );
  });

  it('leaves out every thumbnail sheet of the generated backgrounds: a phone has no picker that shows them', () => {
    const sheets = readdirSync(join(import.meta.dirname, '../src/assets')).filter((f) =>
      f.startsWith('generated-'),
    );
    expect(sheets.length).toBeGreaterThan(8);
    const built = sheets.map((f) => `assets/${f.replace('.webp', '-vqq2jVFX.webp')}`);
    const more: SetBundle = { ...bundle, 'assets/logo.webp': asset('assets/logo.webp') };
    for (const f of built) more[f] = asset(f);
    expect(allFiles(more)).toEqual(expect.arrayContaining(built));
    const phone = compactFiles(more, { root: ROOT });
    expect(phone.filter((f) => f.includes('generated'))).toEqual([]);
    expect(phone).toContain('assets/logo.webp');
  });

  it('never the editor, its Konva chunk, the live view or the import worker', () => {
    const c = compactFiles(bundle, { root: ROOT });
    for (const f of [
      'assets/EditorView.js',
      'assets/konva.js',
      'assets/LiveView.js',
      'assets/import.worker-dddd4444.js',
    ])
      expect(c).not.toContain(f);
  });

  it('the compact chunk starts with the shell, and only a song’s words and a plan come later', () => {
    expect(COMPACT_START).toEqual(['src/views/compact/index.ts']);
    expect(COMPACT_LAZY).toEqual(['src/views/words/WordsPage.tsx', 'src/views/plans/PlanPage.tsx']);
    // The defaults: the playlists and previews pages are no longer on the compact path.
    const c = compactFiles(bundle, { root: ROOT });
    expect(c).not.toContain('assets/PlaylistsView.js');
    expect(c).not.toContain('assets/PreviewsView.js');
  });

  it('a module the shell starts (COMPACT_START) joins with its imports', () => {
    const c = compactFiles(bundle, { root: ROOT, start: ['src/views/live/LiveView.tsx'], lazy: [] });
    expect(c).toContain('assets/LiveView.js');
    expect(c).not.toContain('assets/PlaylistsView.js');
  });

  it('B3 WordArt: the desktop thumbnail worker and the warp painter chunk it loads are never precached for a phone', () => {
    const withBent: SetBundle = {
      ...bundle,
      'assets/thumbBent.worker-eeee5555.js': asset(
        'assets/thumbBent.worker-eeee5555.js',
        'const w=()=>import("./warp-ffff6666.js");',
      ),
      'assets/warp-ffff6666.js': asset('assets/warp-ffff6666.js', ''),
    };
    const c = compactFiles(withBent, { root: ROOT });
    expect(c).toContain('assets/thumb.worker-bbbb2222.js');
    expect(c).not.toContain('assets/thumbBent.worker-eeee5555.js');
    expect(c).not.toContain('assets/warp-ffff6666.js');
    expect(allFiles(withBent)).toContain('assets/thumbBent.worker-eeee5555.js');
  });
});
