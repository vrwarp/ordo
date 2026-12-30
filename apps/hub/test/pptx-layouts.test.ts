/**
 * The layouts and themes a PowerPoint import keeps for new slides (design/31 §4.7) on the hub's own job path: stored
 * like the slides' parts, and an import without them whenever they fail. Decks are synthetic.
 */
import { isPictureFrame, type Presentation, type Slide } from '@ordo/domain';
import { parsePptxScene } from '@ordo/importers/pptx-client.ts';
import type { PartSource } from '@ordo/pptx-scene/opc.ts';
import { buildDeck, imageRel, pic, PNG_1X1, themedDeck } from '@ordo/pptx-scene/test-util.ts';
import { rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobCtx } from '../src/jobs.ts';
import { mediaIdsIn } from '../src/liveview.ts';
import type { CpuPool } from '../src/pool.ts';
import { clientSceneTask, type ClientSceneTaskInput } from '../src/pptx/clientScene.ts';
import { nativeJob } from '../src/pptx/nativeJob.ts';
import { layoutsTask, sceneTask } from '../src/pptx/sceneTask.ts';
import type {
  LayoutsTaskInput,
  PptxNativePayload,
  PptxNativeResult,
  SceneTaskInput,
} from '../src/pptx/shared.ts';
import { ffmpeg } from './fixtures.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';
import { slidesOf, storeDeck, waitJob, zipDeck } from './pptx-helpers.ts';

let hub: TestHub;
let dir: string;
/** Real pictures: the hub prepares them. */
const deck = async (): Promise<PartSource> => {
  const parts = new Map(themedDeck());
  for (const [name, c] of [
    ['logo', 'red'],
    ['extra', 'blue'],
  ] as const)
    parts.set(
      `ppt/media/${name}.png`,
      await readFile(
        ffmpeg(dir, `${name}.png`, ['-f', 'lavfi', '-i', `color=c=${c}:s=64x36`, '-frames:v', '1']),
      ),
    );
  expect(parts.get('ppt/media/logo.png')).not.toEqual(PNG_1X1);
  return parts;
};

beforeAll(async () => {
  hub = await startHub();
  dir = tempDir('ordo-pptx-layouts-');
}, 60_000);
afterAll(async () => {
  await hub?.cleanup();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** The job run here with a pool of the test's own. */
async function run(payload: PptxNativePayload, fail?: (kind: string, i: SceneTaskInput) => boolean) {
  let cur = payload;
  const logs: string[] = [];
  const pool = {
    run: (async (kind: string, input: SceneTaskInput) => {
      if (kind === 'pptx-client-scene') return clientSceneTask(input as unknown as ClientSceneTaskInput);
      if (fail?.(kind, input)) throw new Error('cpu worker exited with code 134 while working');
      return kind === 'pptx-layouts' ? layoutsTask(input as unknown as LayoutsTaskInput) : sceneTask(input);
    }) as CpuPool['run'],
  };
  const out = (await nativeJob(hub.imports.pptx.deps, { pool })({
    id: `lay-${Math.random().toString(36).slice(2)}`,
    payload: cur,
    signal: new AbortController().signal,
    progress: () => undefined,
    log: (l: string) => {
      logs.push(l);
    },
    setPayload: (next) => {
      cur = next;
    },
  } as JobCtx<PptxNativePayload>)) as PptxNativeResult;
  return { p: hub.lib.presentations.must(out.presentationId), out, logs };
}

/** What a slide shows and carries, without what every import makes anew. */
const same = (p: Presentation) => {
  const files = (json: string) =>
    json.replace(
      /"(\w*[mM]ediaId)":"([^"]+)"/g,
      (_m, k, id) => `"${k}":"${hub.lib.media.get(id)?.original.hash}"`,
    );
  return slidesOf(p).map((s: Slide) => {
    const { id: _i, theme: _t, lyricObjectId: _y, pptx, objects, ...rest } = s;
    const { digest: _d, ...provenance } = pptx!;
    return JSON.parse(
      files(JSON.stringify({ ...rest, provenance, objects: objects.map(({ id: _o, ...o }) => o) })),
    );
  });
};

describe('a PowerPoint import keeps the file’s layouts and themes', () => {
  it('stores them with the presentation, their pictures once and in use', async () => {
    const hash = await storeDeck(hub, await zipDeck(await deck(), dir));
    const job = await waitJob(hub, hub.imports.pptx.queueNative(hash, 'Themed.pptx', {}).id);
    expect(job.error).toBeUndefined();
    const p = hub.lib.presentations.must((job.result as PptxNativeResult).presentationId);
    const { themes, layouts } = p.meta;
    expect(themes!.map((t) => t.name)).toEqual(['Warm & Calm', 'Theme 2']);
    expect(layouts!.map((l) => l.name)).toEqual(['Opening', 'Photo', 'Extra picture', 'Title and content']);
    expect(slidesOf(p).map((s) => s.theme)).toEqual([themes![0]!.id, themes![0]!.id, themes![1]!.id]);
    expect(layouts![1]!.slide.objects.filter(isPictureFrame)).toHaveLength(1);
    expect(JSON.stringify(p)).not.toMatch(/pptxmedia:|pptxgeom:/);
    const shown = new Set(layouts!.flatMap((l) => [...mediaIdsIn(l.slide)]));
    expect(shown.size).toBe(2);
    const slides = new Set(slidesOf(p).flatMap((s) => [...mediaIdsIn(s)]));
    // Slide 1 shows its layout's logo: one stored picture for both.
    expect([...shown].filter((id) => slides.has(id))).toHaveLength(1);
    for (const id of shown) {
      expect(mediaIdsIn(p)).toContain(id);
      expect(hub.lib.files.fileReferenced(hub.lib.media.must(id).original.hash)).toBe(true);
    }
    // The import tells of its slides alone.
    expect(p.source!.log ?? '').not.toMatch(/layout/i);
  }, 120_000);

  it('imports the slides as before when the layouts cannot be read', async () => {
    const hash = await storeDeck(hub, await zipDeck(await deck(), dir));
    const whole = await run({ hash, name: 'A.pptx', options: {} });
    const less = await run({ hash, name: 'A.pptx', options: {} }, (kind) => kind === 'pptx-layouts');
    expect(whole.p.meta.layouts).toHaveLength(4);
    expect(less.p.meta.layouts).toBeUndefined();
    expect(less.p.meta.themes).toBeUndefined();
    expect(slidesOf(less.p).some((s) => s.theme)).toBe(false);
    expect(same(less.p)).toEqual(same(whole.p));
    expect(less.p.source!.log).toBe(whole.p.source!.log);
    expect(less.out).toMatchObject({ slides: 3, native: whole.out.native, hybrid: whole.out.hybrid });
    expect(less.logs.join('\n')).toMatch(/layouts could not be read .*imported without them/);
  }, 120_000);

  it('prepares a picture for the slides alone, however large a layout shows it', async () => {
    const png = await readFile(
      ffmpeg(dir, 'wide.png', ['-f', 'lavfi', '-i', 'testsrc=s=3000x1700', '-frames:v', '1']),
    );
    const at = (cx: number, cy: number) => pic({ id: 9, x: 0, y: 0, cx, cy, rId: 'rId2' });
    const rels = [imageRel('rId2', 'wide.png')];
    const parts = buildDeck({
      layouts: [{}, { shapes: at(12_192_000, 6_858_000), rels }],
      slides: [{ shapes: at(914_400, 518_160), rels }],
      media: { 'ppt/media/wide.png': png },
    });
    const hash = await storeDeck(hub, await zipDeck(parts, dir));
    const less = await run({ hash, name: 'A.pptx', options: {} }, (kind) => kind === 'pptx-layouts');
    const whole = await run({ hash, name: 'A.pptx', options: {} });
    expect(whole.p.meta.layouts!.flatMap((l) => [...mediaIdsIn(l.slide)])).toEqual([
      ...mediaIdsIn(slidesOf(whole.p)[0]),
    ]);
    expect(same(whole.p)).toEqual(same(less.p));
  }, 120_000);

  it('takes them from the browser’s scene, and the slides without them when they are malformed', async () => {
    const parts = await deck();
    const file = await zipDeck(parts, dir);
    const hash = await storeDeck(hub, file);
    const { scene } = await parsePptxScene(new Uint8Array(await readFile(file)));
    expect(scene.layouts!.layouts).toHaveLength(4);
    const withScene = async (s: unknown) => {
      const tmp = join(dir, `${Math.random().toString(36).slice(2)}.json`);
      await writeFile(tmp, JSON.stringify(s));
      const stored = await hub.store.put(tmp, { ext: 'json', mime: 'application/json' });
      return run(
        { hash, name: 'B.pptx', options: {}, sceneHash: stored.hash } as PptxNativePayload,
        (_kind, i) => !i.rescue,
      );
    };
    const good = await withScene(scene);
    expect(good.p.meta.layouts).toHaveLength(4);
    expect(good.p.meta.themes).toHaveLength(2);
    expect(slidesOf(good.p).every((s) => good.p.meta.themes!.some((t) => t.id === s.theme))).toBe(true);
    const l = scene.layouts!;
    const one = await withScene({
      ...scene,
      layouts: { ...l, layouts: [{ ...l.layouts[0], slide: { id: 1 } }, ...l.layouts.slice(1)] },
    });
    expect(one.p.meta.layouts).toHaveLength(3);
    for (const layouts of [
      'no',
      { ...l, themes: Array(999).fill(l.themes[0]) },
      { ...l, slides: [[0, 99]] },
    ]) {
      const bad = await withScene({ ...scene, layouts });
      expect(bad.p.meta.layouts).toBeUndefined();
      expect(same(bad.p)).toEqual(same(good.p));
    }
  }, 120_000);
});
