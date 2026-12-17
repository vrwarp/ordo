/**
 * C4 (track B): a scene parsed in the browser for a deck with embedded faces. With ORDO_BROWSER_FONTS off (or B3 off),
 * the hub refuses it as in 0.14.0 and parses the deck itself; with it on, the hub keeps the scene only when the faces
 * the browser measured with are exactly those it decoded itself (`sameEmbeddedFaces`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parsePptxScene, type PptxClientScene } from '@ordo/importers';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { embeddedFontsConfig } from '../src/config.ts';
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
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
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
    expect(hub.lib.scopedFonts(result.presentationId)).toHaveLength(1);
  });

  it('B off: a deck without embedded faces keeps the browser scene (today)', async () => {
    const parts = embeddedFontsDeck([], { table: 'Arial' });
    const scene = (await parsePptxScene(await zipped(parts))).scene;
    const { log } = await importWithScene(hub, dir, parts, scene);
    expect(log).toMatch(/the hub checked its scene/);
  });
});
