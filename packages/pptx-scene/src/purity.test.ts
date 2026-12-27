import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * design/27 §1: pptx-scene is pure TypeScript with no runtime dependency (no DOM, no zip, no fs), so it runs
 * on the hub's CPU pool and in Node alike. Code outside tests imports only its own modules, types from
 * `@ordo/domain`, and the few domain modules that are plain tables and functions shared with the renderer
 * (the Wingdings/Symbol bullet table, the script fallback families and the script scan, design/27 §1 and
 * §10; the stored path data tokeniser, §3.1; M9: the missing kinds, `missing.ts`, the palettes of
 * decorations and tables, `palette.ts`, and a table cell's style entry, `cellstyle.ts`), which import nothing at
 * run time but each other. Since M6
 * also the renderer's geometry engine without its drawer (`@ordo/renderer/geom`: the preset table, the
 * compiler, the evaluator, arcs and the path builder; M6 repair: the drawing estimate, `cost.ts`, with the
 * outline as drawn, `outline.ts`, its line ends, `ends.ts` and `markers.ts`, and stored paths built at a box,
 * `built.ts`; M6 finish: what a shape covers, `bounds.ts`; M6 merge repair: the stops a gradient is drawn with,
 * `stops.ts`; M9 leaf-legacy: how a path's sub-paths nest and the even-odd area that follows, `nesting.ts`), so a
 * custGeom means in the converter what it means when drawn, and costs what it costs; those
 * import nothing at run time but each other and the pure domain modules. Since M9 also the renderer's sfnt
 * reader and cmap (`@ordo/renderer/text/sfnt`, moved there from `metrics.ts`), which import nothing at run
 * time but each other. B2-B5's converter switches (`wordart.ts`, `songtools.ts`, `pictureFx.ts`: one constant each,
 * read by `version.ts` `converterVersion`) are pure domain modules too, and so is 0.15.0's `adjWide.ts` (one constant,
 * read by the geometry's `built.ts`), and `chartCost.ts` (what a chart costs to draw in one turn, read by `readChart`).
 */
const PURE_DOMAIN = [
  'bullets.ts',
  'cellstyle.ts',
  'defaults.ts',
  'missing.ts',
  'palette.ts',
  'pathdata.ts',
  'readable.ts',
  'wordart.ts',
  'songtools.ts',
  'pictureFx.ts',
  'pictureShadow.ts',
  'charts.ts',
  'adjWide.ts',
  'chartCost.ts',
  // Whether charts are read and laid out as PowerPoint draws them (a switch and a pure test of a chart).
  'chartPpt.ts',
  // 0.16.0: the SO switches (read by defaults.ts for the lower-third look) and HD-2's switch (read by version.ts and
  // the converter): constants and one pure function each, no imports.
  'serviceOrder.ts',
  'tableVert.ts',
  // 0.16.0 ET6 deepen 1: the progress look's switch, which chartCost.ts reads as its default (`chartShapeCost`):
  // one constant, no imports.
  'progressLook.ts',
  // 0.16.0 pptweb findings: the converter's fix switches (read by version.ts and the converter): constants, no imports.
  'pptxWeb016.ts',
  // 0.16.0 N7 (d): the 0.16.0 fix switches (`CHART_LINE_STYLE_ON`, read by version.ts and the converter): constants
  // only, no imports.
  'fx016.ts',
  // PowerPoint's baselines and gaps: the converter's two switches and the fonts' ratios. No imports.
  'officeAscent.ts',
  // Links in speaker notes: how notes keep one (read by notes.ts), and which addresses are links. Functions only.
  'noteLinks.ts',
  'links.ts',
  // design/36: how many effects a slide has at most.
  'build.ts',
  'content.ts',
];
const PURE_GEOM = [
  'compile.ts',
  'eval.ts',
  'arc.ts',
  'path.ts',
  'ops.ts',
  'presets.gen.ts',
  'cost.ts',
  'outline.ts',
  'ends.ts',
  'markers.ts',
  'built.ts',
  'bounds.ts',
  'stops.ts',
  'nesting.ts',
];
const PURE_SFNT = ['reader.ts', 'cmap.ts'];
/** M9 (`tables-conv`): the renderer's line breaking, so a table's measure breaks where the drawer does. */
const PURE_TEXT = ['breaks.ts'];
const IMPORT = /^\s*(import|export)\s+(type\s+)?[^'"]*?from\s+'([^']+)'/gm;
const IMPURE = /\brequire\(|\bimport\(|\bprocess\.|\bdocument\.|\bwindow\.|\bfetch\(/;

describe('package purity', () => {
  const dir = import.meta.dirname;
  // Tests and their browser pages (`*.page.test-util.ts`, bundled for Chromium) are not the package.
  const sources = readdirSync(dir).filter(
    (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.page.test-util.ts'),
  );

  it.each(sources)('%s imports only its own modules, @ordo/domain types and pure domain tables', (file) => {
    const src = readFileSync(join(dir, file), 'utf8');
    for (const m of src.matchAll(IMPORT)) {
      const [, , typeOnly, spec] = m;
      if (spec!.startsWith('./')) continue;
      if (!typeOnly && PURE_DOMAIN.some((p) => spec === `@ordo/domain/${p}`)) continue;
      if (PURE_GEOM.some((p) => spec === `@ordo/renderer/geom/${p}`)) continue;
      if (PURE_SFNT.some((p) => spec === `@ordo/renderer/text/sfnt/${p}`)) continue;
      if (PURE_TEXT.some((p) => spec === `@ordo/renderer/text/${p}`)) continue;
      expect(`${file}: ${spec} ${typeOnly ? 'type' : 'value'}`).toBe(`${file}: @ordo/domain type`);
    }
    expect(src).not.toMatch(IMPURE);
  });

  it.each(PURE_DOMAIN)('domain %s imports nothing at run time but the other pure modules', (file) => {
    const src = readFileSync(join(dir, '../../domain/src', file), 'utf8');
    for (const m of src.matchAll(IMPORT)) {
      const [, , typeOnly, spec] = m;
      if (typeOnly) continue;
      expect(`${file}: ${spec}`).toMatch(new RegExp(`^${file}: \\./(${PURE_DOMAIN.join('|')})$`));
    }
    expect(src).not.toMatch(IMPURE);
  });

  it.each(PURE_GEOM)(
    'renderer geom/%s imports nothing at run time but the other pure geometry modules',
    (file) => {
      const src = readFileSync(join(dir, '../../renderer/src/geom', file), 'utf8');
      for (const m of src.matchAll(IMPORT)) {
        const [, , typeOnly, spec] = m;
        if (typeOnly) continue;
        if (PURE_DOMAIN.some((p) => spec === `@ordo/domain/${p}`)) continue;
        expect(`${file}: ${spec}`).toMatch(
          new RegExp(`^${file}: \\./(${PURE_GEOM.join('|').replaceAll('.', '\\.')})$`),
        );
      }
      expect(src).not.toMatch(IMPURE);
    },
  );

  it.each(PURE_TEXT)('renderer text/%s imports nothing at run time but npm linebreak', (file) => {
    const src = readFileSync(join(dir, '../../renderer/src/text', file), 'utf8');
    for (const m of src.matchAll(IMPORT)) {
      const [, , typeOnly, spec] = m;
      if (typeOnly) continue;
      expect(`${file}: ${spec}`).toBe(`${file}: linebreak`);
    }
    expect(src).not.toMatch(IMPURE);
  });

  it.each(PURE_SFNT)(
    'renderer text/sfnt/%s imports nothing at run time but the other sfnt modules',
    (file) => {
      const src = readFileSync(join(dir, '../../renderer/src/text/sfnt', file), 'utf8');
      for (const m of src.matchAll(IMPORT)) {
        const [, , typeOnly, spec] = m;
        if (typeOnly) continue;
        expect(`${file}: ${spec}`).toMatch(
          new RegExp(`^${file}: \\./(${PURE_SFNT.join('|').replaceAll('.', '\\.')})$`),
        );
      }
      expect(src).not.toMatch(IMPURE);
    },
  );
});
