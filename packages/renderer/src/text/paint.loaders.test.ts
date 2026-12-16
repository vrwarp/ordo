import { afterEach, describe, expect, it } from 'vitest';
import { ratingsGeneration } from '../geombudget.ts';
import { loadShapeDrawers, shapeDrawersWanted } from '../shape.ts';
import { unitsGeneration } from '../units.ts';
import { type GlyphPainter, glyphPainterFor, PLAIN_PAINTER, registerGlyphPainter } from './paint.ts';
import {
  glyphPaintersGeneration,
  glyphPaintersWanted,
  loadGlyphPainters,
  registerGlyphPainterLoader,
} from './painterLoaders.ts';

/*
 * B3 WordArt: the warp painter is loaded the first time a slide holds a warped text (`loadGlyphPainters`, folded
 * into `loadShapeDrawers`, which every drawing path awaits), once, and a failed load is tried again later. Its
 * registration raises a generation that the effect units and the ratings key on, so nothing drawn plain before the
 * painter loaded is reused after (spec-b3-wordart §5 stale risk (a)).
 */

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

const text = (extra: Record<string, unknown> = {}) => ({
  id: 't',
  type: 'text',
  box: { x: 0, y: 0, w: 100, h: 50, rotation: 0 },
  text: 'Arch',
  ...extra,
});
const warped = text({ warp: { preset: 'textArchUp' } });
const PAINTER: GlyphPainter = { kind: 'warp', glyphs: PLAIN_PAINTER.glyphs, rect: PLAIN_PAINTER.rect };

describe('the glyph painters loaded per kind', () => {
  it('wants the warp painter only for a warped text, with a loader and no painter registered', () => {
    expect(glyphPaintersWanted([warped])).toEqual([]);
    offs.push(registerGlyphPainterLoader('warp', async () => {}));
    expect(glyphPaintersWanted([text(), warped, warped])).toEqual(['warp']);
    expect(glyphPaintersWanted([text(), { type: 'shape', warp: {} }, null, 7])).toEqual([]);
    // Folded into the shape drawers every drawing path already asks for.
    expect(shapeDrawersWanted([warped])).toEqual(['warp']);
    offs.push(registerGlyphPainter('warp', (o) => !!o.warp, PAINTER));
    expect(glyphPaintersWanted([warped])).toEqual([]);
    expect(shapeDrawersWanted([warped])).toEqual([]);
  });

  it('imports once, registers, raises the generation, and tells the caller to draw again', async () => {
    let imports = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        imports++;
        await gate;
        offs.push(registerGlyphPainter('warp', (o) => !!o.warp, PAINTER));
      }),
    );
    const gen = glyphPaintersGeneration();
    const units = unitsGeneration();
    const ratings = ratingsGeneration();
    const a = loadGlyphPainters([warped]);
    const b = loadShapeDrawers([warped]);
    release();
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(imports).toBe(1);
    expect(glyphPainterFor(warped as never)).toBe(PAINTER);
    expect(glyphPaintersGeneration()).toBeGreaterThan(gen);
    expect(unitsGeneration()).not.toBe(units);
    expect(ratingsGeneration()).not.toBe(ratings);
    expect(await loadGlyphPainters([warped])).toBe(false);
  });

  it('a failed load resolves false, leaves the plain painter and is tried again later', async () => {
    let tries = 0;
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        tries++;
        if (tries === 1) throw new Error('offline');
        offs.push(registerGlyphPainter('warp', (o) => !!o.warp, PAINTER));
      }),
    );
    expect(await loadGlyphPainters([warped])).toBe(false);
    expect(glyphPainterFor(warped as never)).toBe(PLAIN_PAINTER);
    expect(shapeDrawersWanted([warped])).toEqual(['warp']);
    expect(await loadGlyphPainters([warped])).toBe(true);
    expect(tries).toBe(2);
  });

  it('unregistering raises the generation too', () => {
    const gen = glyphPaintersGeneration();
    const off = registerGlyphPainter('warp', () => true, PAINTER);
    const mid = glyphPaintersGeneration();
    off();
    expect(mid).toBeGreaterThan(gen);
    expect(glyphPaintersGeneration()).toBeGreaterThan(mid);
  });
});

describe('who registers the warp loader', () => {
  it("not the renderer's index (the thumbnail worker a phone runs must never load the 40-preset table)", async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/warpLoader|registerWordArtLoader|text\/warp\.ts/);
    const paint = readFileSync(new URL('./paint.ts', import.meta.url), 'utf8');
    expect(paint).not.toMatch(/import\(/);
  });

  it('a bounded wait: past waitMs from the load’s start it resolves false and the load goes on; a later call waits only what is left', async () => {
    let release!: () => void;
    let imports = 0;
    offs.push(
      registerGlyphPainterLoader('warp', () => {
        imports++;
        return new Promise<void>((r) => {
          release = () => {
            offs.push(registerGlyphPainter('warp', (o) => !!o.warp, PAINTER));
            r();
          };
        });
      }),
    );
    const t0 = performance.now();
    await expect(loadShapeDrawers([warped], { painterWaitMs: 60 })).resolves.toBe(false);
    expect(performance.now() - t0).toBeGreaterThanOrEqual(50);
    // The wait is spent: a later call does not wait again for the same load.
    const t1 = performance.now();
    await expect(loadGlyphPainters([warped], 60)).resolves.toBe(false);
    expect(performance.now() - t1).toBeLessThan(40);
    expect(imports).toBe(1);
    expect(glyphPainterFor(warped as never)).toBe(PLAIN_PAINTER);
    // The load lands: the painter is registered, and the next call has nothing to load.
    const gen = glyphPaintersGeneration();
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(glyphPainterFor(warped as never)).toBe(PAINTER);
    expect(glyphPaintersGeneration()).toBeGreaterThan(gen);
    await expect(loadGlyphPainters([warped], 60)).resolves.toBe(false);
    expect(imports).toBe(1);
  });

  it('a loader that throws at once resolves false, never throws to the drawer', async () => {
    offs.push(
      registerGlyphPainterLoader('warp', () => {
        throw new Error('no chunk');
      }),
    );
    await expect(loadShapeDrawers([warped])).resolves.toBe(false);
    await expect(loadShapeDrawers([warped], { painterWaitMs: 10 })).resolves.toBe(false);
  });
});
