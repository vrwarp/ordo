/**
 * 0.16.0 N6 check (F7): `storePictures` sniffs each part's format once. With SVG parts stored as SVG media items
 * (`SVG_BLIP_ON`) it reads a picture's header to tell an SVG from a raster, and hands that header on, so a raster
 * part costs no more opens of its file than `pictureFor` alone does.
 */
import type * as fsp from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pictureFor, storePictures } from '../src/pptx/pictures.ts';
import type { PptxDeps } from '../src/pptx/shared.ts';
import { ffmpeg } from './fixtures.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';

const opened: string[] = [];
vi.mock('node:fs/promises', async (importOriginal) => {
  const m = await importOriginal<typeof fsp>();
  return {
    ...m,
    open: (...a: Parameters<typeof m.open>) => {
      opened.push(String(a[0]));
      return m.open(...a);
    },
  };
});

const fx = tempDir('ordo-pictures-header-');
afterAll(() => rmSync(fx, { recursive: true, force: true }));
const still = (name: string, src: string) => ffmpeg(fx, name, ['-f', 'lavfi', '-i', src, '-frames:v', '1']);

describe('storePictures reads a picture header once', () => {
  let hub: TestHub;
  let deps: PptxDeps;
  let dir: string;
  beforeAll(async () => {
    hub = await startHub();
    deps = hub.imports.pptx.deps;
    dir = await hub.store.tmpDir();
  });
  afterAll(async () => {
    await hub.cleanup();
  });
  const opensOf = (file: string) => opened.filter((p) => p === file).length;

  it('a raster part opens its file as often as pictureFor alone (SVG switch on, the default)', async () => {
    const a = still('a.png', 'testsrc=size=64x48');
    const b = still('b.png', 'color=c=blue:s=64x48');
    const signal = new AbortController().signal;
    await pictureFor(deps, a, 1920, { dir, timeoutMs: 120_000, signal, name: 'a', tags: [] });
    const alone = opensOf(a);
    expect(alone).toBeGreaterThan(0);
    const res = await storePictures(deps, [{ part: 'ppt/media/image1.png', file: b, need: 1920 }], {
      dir,
      timeoutMs: 120_000,
      signal,
      done: [],
      save: () => {},
      name: (part) => part,
      tags: [],
      log: () => {},
    });
    expect(res).toMatchObject({ prepared: 1, failed: [] });
    expect(opensOf(b)).toBe(alone);
  });
});
