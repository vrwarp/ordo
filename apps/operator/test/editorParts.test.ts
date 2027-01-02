/**
 * Deepen 2 (BND): the editor-tools galleries and sections load on first use, not with the editor. The editor chunk
 * (`views/editor/EditorView.tsx` and everything it imports statically) grew 112.7 kB with tracks I, W, S, E and K; the
 * chart section, gallery and data grid (K), the Effects section and bar action (E), the WordArt look section, gallery
 * and Bend bar action (W) and the shape gallery, Change shape, Crop to shape, flips and geometry editor (S) are
 * `lazyPart`s (views/editor/editorParts.tsx): their one module (editorToolsModule.ts, its own chunk) is imported the
 * first time one of them renders.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as parts from '../src/views/editor/editorParts.tsx';
import { lazyPart } from '../src/views/editor/lazyPart.tsx';

const SRC = resolve(import.meta.dirname, '../src');

/** The files a source file imports at run time (type-only imports are erased), relative ones only. */
function runtimeImports(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of src.matchAll(/^\s*(?:import|export)\s+(type\s+)?([\s\S]*?)\s*from\s*'(\.[^']+)'/gm)) {
    const [, typeOnly, names, spec] = m;
    if (typeOnly) continue;
    const braces = /^\{([\s\S]*)\}$/.exec(names!.trim());
    if (braces && braces[1]!.split(',').every((n) => !n.trim() || /^type\s/.test(n.trim()))) continue;
    out.push(resolve(dirname(file), spec!));
  }
  for (const m of src.matchAll(/^\s*import\s*'(\.[^']+)'/gm)) out.push(resolve(dirname(file), m[1]!));
  return out;
}

/** Every operator source the editor's entry reaches through static imports. */
function editorClosure(): Set<string> {
  const seen = new Set<string>();
  const queue = [join(SRC, 'views/editor/EditorView.tsx')];
  while (queue.length) {
    const f = queue.shift()!;
    if (seen.has(f) || !f.startsWith(SRC)) continue;
    seen.add(f);
    queue.push(...runtimeImports(f));
  }
  return seen;
}

/** The modules loaded on first use (each holds editor-tools UI only a selection or an insert needs). */
const ON_FIRST_USE = [
  'views/editor/editorToolsModule.ts',
  'views/editor/ChartTools.tsx',
  'views/editor/ops/chart.ts',
  'views/editor/Effects.tsx',
  'views/editor/TextLook.tsx',
  'views/editor/textContrast.ts',
  'views/editor/BendBar.tsx',
  'views/editor/ShapeTools.tsx',
];

describe('the editor chunk', () => {
  it('imports no editor-tools gallery or section module statically (they load on first use)', () => {
    const closure = editorClosure();
    expect(closure.has(join(SRC, 'views/editor/SlideCanvas.tsx'))).toBe(true);
    expect(ON_FIRST_USE.filter((m) => closure.has(join(SRC, m)))).toEqual([]);
  });
});

describe('lazyPart', () => {
  it('renders nothing until its module is loaded, then the component, synchronously, with its props', async () => {
    let loads = 0;
    const Part = lazyPart(async () => {
      loads++;
      return ({ word }: { word: string }) => createElement('b', null, word);
    });
    expect(renderToStaticMarkup(createElement(Part, { word: 'amen' }))).toBe('');
    expect(Part.loaded()).toBe(false);
    await Part.preload();
    await Part.preload();
    expect(loads).toBe(1);
    expect(Part.loaded()).toBe(true);
    expect(renderToStaticMarkup(createElement(Part, { word: 'amen' }))).toBe('<b>amen</b>');
  });

  it('a failed load renders nothing and is tried again on the next preload', async () => {
    let fail = true;
    const Part = lazyPart(async () => {
      if (fail) throw new Error('offline');
      return () => createElement('i', null, 'ok');
    });
    await expect(Part.preload()).rejects.toThrow('offline');
    expect(renderToStaticMarkup(createElement(Part, {}))).toBe('');
    fail = false;
    await Part.preload();
    expect(renderToStaticMarkup(createElement(Part, {}))).toBe('<i>ok</i>');
  });
});

describe('preloadEditorParts', () => {
  it('loads every part (a server render of the editor then shows each as the editor does)', async () => {
    const all = Object.entries(parts).filter(([, v]) => typeof v === 'function' && 'loaded' in v) as [
      string,
      { loaded(): boolean },
    ][];
    expect(all.map(([k]) => k).sort()).toEqual([
      'ChangeShapePicker',
      'ChartDataGrid',
      'ChartGallery',
      'ChartSection',
      'CropShapePicker',
      'CropToShapeButton',
      'EffectsSection',
      'FlipButtons',
      'ProgressGallery',
      'QrDialog',
      'QrGallery',
      'QrSection',
      'ShapeBarChangeShape',
      'ShapeGeometryEditor',
      'ShapeInsertGallery',
      'TextLookSection',
      'WordArtGallery',
    ]);
    await parts.preloadEditorParts();
    expect(all.filter(([, p]) => !p.loaded()).map(([k]) => k)).toEqual([]);
  });
});
