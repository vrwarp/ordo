/**
 * C4 (track B): a scene parsed in the browser for a deck with embedded faces. With ORDO_BROWSER_FONTS off (or B3 off),
 * the hub refuses it as in 0.14.0 and parses the deck itself; with it on, the hub keeps the scene only when the faces
 * the browser measured with are exactly those it decoded itself (`sameEmbeddedFaces`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parsePptxScene, type PptxClientScene } from '@ordo/importers';
import { eotTask } from '@ordo/importers/fonts/eot.ts';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { browserFontsConfig, embeddedFontsConfig } from '../src/config.ts';
import { cpuPool } from '../src/pool.ts';
import type { PptxNativeResult } from '../src/pptx/shared.ts';
import { type DeckFace, embeddedFontsDeck } from './embeddedDecks.ts';
import { writeEot } from './eotFixture.ts';
import { MONO } from './eotVariants.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';
import { storeDeck, waitJob, zipDeck } from './pptx-helpers.ts';

const FAMILY = 'Ordo Embedded Test';
const monoFace = (): DeckFace => ({
  typeface: FAMILY,
  slot: 'regular',
  part: 'ppt/fonts/font1.fntdata',
  bytes: new Uint8Array(writeEot(new Uint8Array(readFileSync(MONO)))),
});

async function zipped(parts: Map<string, Uint8Array>): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [k, v] of parts) z.file(k, v);
  return z.generateAsync({ type: 'uint8array' });
}

/** Import `parts` on `hub` with `scene` uploaded beside it; the job and its result. */
export async function importWithScene(
  hub: TestHub,
  dir: string,
  parts: Map<string, Uint8Array>,
  scene: PptxClientScene | undefined,
) {
  const file = await zipDeck(parts, dir, `${Math.random().toString(36).slice(2)}.pptx`);
  const hash = await storeDeck(hub, file);
  let sceneHash: string | undefined;
  if (scene) {
    const tmp = hub.store.tmpPath('json');
    writeFileSync(tmp, JSON.stringify(scene));
    sceneHash = (await hub.store.put(tmp, { ext: 'json', mime: 'application/json' })).hash;
  }
  const job = await waitJob(hub, hub.imports.pptx.queueNative(hash, 'Fonts.pptx', {}, sceneHash).id);
  if (job.state !== 'done') throw new Error(`import failed: ${job.error}\n${job.log.join('\n')}`);
  return { job, log: job.log.join('\n'), result: job.result as PptxNativeResult };
}

describe.skipIf(!existsSync(MONO))('a browser scene for a deck with embedded faces (C4)', () => {
  let hub: TestHub;
  const dir = tempDir();
  beforeAll(async () => {
    // B off explicitly (whatever BROWSER_FONTS_ON says), B3 on.
    hub = await startHub({
      embeddedFonts: embeddedFontsConfig('on'),
      browserFonts: browserFontsConfig('off'),
    });
  });
  afterAll(async () => {
    await hub?.cleanup();
  });

  it('B off: a scene for a deck with a scoped face is refused with 0.14.0’s line; the hub parses the deck', async () => {
    const parts = embeddedFontsDeck([monoFace()], { table: FAMILY });
    const scene = (await parsePptxScene(await zipped(parts))).scene;
    const { log, result } = await importWithScene(hub, dir, parts, scene);
    expect(log).toContain('the scene parsed in the browser was not used (embedded fonts): parsed here');
    expect(log).not.toMatch(/the hub checked its scene/);
    expect(hub.lib.fonts.scopedFonts(result.presentationId)).toHaveLength(1);
  });

  it('B off: a stale tab whose scene names faces is refused, never trusted', async () => {
    const parts = embeddedFontsDeck([monoFace()], { table: FAMILY });
    const { log } = await importWithScene(hub, dir, parts, await browserScene(parts));
    expect(log).toContain('the scene parsed in the browser was not used (embedded fonts): parsed here');
    const none = embeddedFontsDeck([], { table: 'Arial' });
    const named = {
      ...(await browserScene(none)),
      embeddedFaces: [
        {
          family: 'X',
          weight: 400,
          style: 'normal' as const,
          hash: 'a'.repeat(64),
          bytes: 1,
          fsType: 0,
          subset: false,
        },
      ],
    };
    expect((await importWithScene(hub, dir, none, named)).log).toContain(
      'not used (its embedded faces are not the ones this hub decoded)',
    );
  });

  it('B off: a deck without embedded faces keeps the browser scene (today)', async () => {
    const parts = embeddedFontsDeck([], { table: 'Arial' });
    const scene = (await parsePptxScene(await zipped(parts))).scene;
    const { log } = await importWithScene(hub, dir, parts, scene);
    expect(log).toMatch(/the hub checked its scene/);
  });
});

/** The browser's parse with the deck's faces decoded (the shared decoder in place of the font decode worker). */
async function browserScene(parts: Map<string, Uint8Array>): Promise<PptxClientScene> {
  return (
    await parsePptxScene(await zipped(parts), {
      embeddedFonts: { decode: async (buf, part) => eotTask({ buf, part }) },
    })
  ).scene;
}

/** A presentation's slides as JSON, without what differs per import (ids, ULIDs such as the lyric object's, the digest). */
function stored(hub: TestHub, presentationId: string): string {
  const p = hub.lib.presentations.must(presentationId);
  return JSON.stringify(
    p.sections
      .flatMap((sec) => sec.slides)
      .map((sl) => ({
        ...sl,
        id: 'x',
        pptx: { ...sl.pptx, digest: 'x' },
        objects: sl.objects.map((o) => ({ ...o, id: 'x' })),
      })),
  ).replace(/"[0-9A-HJKMNP-TV-Z]{26}"/g, '"x"');
}

describe.skipIf(!existsSync(MONO))(
  'ORDO_BROWSER_FONTS on: the hub keeps a scene whose faces are its own (C4)',
  () => {
    let hub: TestHub;
    const dir = tempDir();
    beforeAll(async () => {
      hub = await startHub({
        embeddedFonts: embeddedFontsConfig('on'),
        browserFonts: browserFontsConfig('on'),
      });
    });
    afterAll(async () => {
      vi.restoreAllMocks();
      await hub?.cleanup();
    });

    it('a matching scene is used, and stores what the hub’s own parse stores', async () => {
      const parts = embeddedFontsDeck([monoFace()], { table: FAMILY });
      const scene = await browserScene(parts);
      expect(scene.embeddedFaces).toHaveLength(1);
      const viaScene = await importWithScene(hub, dir, parts, scene);
      expect(viaScene.log).toMatch(/the hub checked its scene/);
      expect(viaScene.log).toMatch(/1 embedded face\(s\) matched/);
      expect(viaScene.log).not.toMatch(/was not used/);
      const own = await importWithScene(hub, dir, parts, undefined);
      expect(own.log).not.toMatch(/the hub checked its scene/);
      expect(stored(hub, viaScene.result.presentationId)).toBe(stored(hub, own.result.presentationId));
      // The rows are the hub's own decode, scoped to each presentation.
      const rows = hub.lib.fonts.scopedFonts(viaScene.result.presentationId);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.file.hash).toBe(scene.embeddedFaces![0]!.hash);
    });

    it('the table is measured with the face: without it the browser’s rows differ (the match is not vacuous)', async () => {
      const parts = embeddedFontsDeck([monoFace()], { table: FAMILY });
      const withFaces = await browserScene(parts);
      const plain = (await parsePptxScene(await zipped(parts))).scene;
      const table = (s: PptxClientScene) =>
        JSON.stringify(s.slides[0]!.slide.objects.find((o) => o.type === 'shape' && 'table' in o && o.table));
      expect(table(withFaces)).not.toBe(table(plain));
    });

    it('an older tab (no faces named) is refused; the hub parses the deck', async () => {
      const parts = embeddedFontsDeck([monoFace()], { table: FAMILY });
      const scene = (await parsePptxScene(await zipped(parts))).scene;
      const { log } = await importWithScene(hub, dir, parts, scene);
      expect(log).toContain(
        'the scene parsed in the browser was not used (its embedded faces are not the ones this hub decoded): parsed here',
      );
    });

    it('a passing failure on the hub (its decode timed out) refuses the scene', async () => {
      const parts = embeddedFontsDeck([monoFace()], { table: FAMILY });
      const scene = await browserScene(parts);
      const pool = cpuPool();
      const real = pool.run.bind(pool);
      const spy = vi
        .spyOn(pool, 'run')
        .mockImplementation(((kind: string, ...rest: unknown[]) =>
          kind === 'eot'
            ? Promise.reject(new Error('the pool task timed out'))
            : (real as (...a: unknown[]) => Promise<unknown>)(kind, ...rest)) as typeof pool.run);
      try {
        const { log, result } = await importWithScene(hub, dir, parts, scene);
        expect(log).toMatch(/not used: timeout/);
        expect(log).toContain('its embedded faces are not the ones this hub decoded');
        expect(hub.lib.fonts.scopedFonts(result.presentationId)).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });

    it('a deck without embedded faces keeps its scene (no faces on either side)', async () => {
      const parts = embeddedFontsDeck([], { table: 'Arial' });
      const { log } = await importWithScene(hub, dir, parts, await browserScene(parts));
      expect(log).toMatch(/the hub checked its scene/);
      expect(log).not.toMatch(/embedded face\(s\) matched/);
    });
  },
);

describe.skipIf(!existsSync(MONO))('B3 off (ORDO_EMBEDDED_FONTS off), B on: stale tabs (C4 deepen)', () => {
  let hub: TestHub;
  const dir = tempDir();
  beforeAll(async () => {
    hub = await startHub({
      embeddedFonts: embeddedFontsConfig('off'),
      browserFonts: browserFontsConfig('on'),
    });
  });
  afterAll(async () => {
    await hub?.cleanup();
  });

  it('a tab that decoded the deck’s faces (its capability was stale) is refused; the hub parses the deck', async () => {
    const parts = embeddedFontsDeck([monoFace()], { table: FAMILY });
    const scene = await browserScene(parts);
    expect(scene.embeddedFaces).toHaveLength(1);
    const { log, result } = await importWithScene(hub, dir, parts, scene);
    expect(log).toContain(
      'the scene parsed in the browser was not used (its embedded faces are not the ones this hub decoded): parsed here',
    );
    expect(hub.lib.fonts.scopedFonts(result.presentationId)).toEqual([]);
  });

  it('a tab that measured without the faces is kept, as 0.14.0 with B3 off', async () => {
    const parts = embeddedFontsDeck([monoFace()], { table: FAMILY });
    const scene = (await parsePptxScene(await zipped(parts))).scene;
    const { log } = await importWithScene(hub, dir, parts, scene);
    expect(log).toMatch(/the hub checked its scene/);
    expect(log).not.toMatch(/embedded face\(s\) matched|was not used/);
  });
});
