import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DEFAULT_LYRIC_STYLE } from '../../packages/domain/src/index.ts';
import { presentationBody } from '../../e2e/bakefixtures.ts';
import { uploadMedia } from '../../e2e/helpers.ts';
import { HubProcess } from '../../e2e/hubproc.ts';
import { hubApi } from '../../e2e/linkhelpers.ts';
import { apiJson, cacheReady, type OutputRec, roleWindow } from '../../e2e/pptxlive.ts';

/**
 * B1 Phase 0 items 3 and 4 (docs/design/29-b1/rebuild-plan.md section 3): the cost of the output's plain live draw
 * of a photo-heavy slide at 1920x1080, and the asset worker's load under rapid GOs, measured on a hub with
 * LibreOffice and `ORDO_PRERENDER=on`. Main has no picture path, so the live draw measured here is what B1's
 * fallback draws. Not a test of the product: it asserts only that the run happened and writes the raw records.
 *
 * Needs the measurement patch (tools/b1-phase0/instrument.patch: a log of every link<->asset message in the link's
 * telemetry) applied and the output rebuilt. Run (2 CPUs, under the heavy lock):
 *   taskset -c 0,1 pnpm exec playwright test -c tools/b1-phase0/playwright.config.ts
 * Writes P0_OUT (default test-results/b1-phase0)/run-<n>.json; tools/b1-phase0/summarise.mjs prints the figures.
 * The deck is synthetic: noise photos made by ffmpeg, labels "Photo slide N".
 */

const PORT = Number(process.env.P0_PORT ?? 33917);
const OUT = process.env.P0_OUT ?? 'test-results/b1-phase0';
const PHOTOS = 60;
const SLIDES = 30;
const PER_SLIDE = 9; // one full-bleed photo and eight tiles
/** The photos' size (P0_PHOTO, default a 12 MP phone photo). */
const PHOTO = process.env.P0_PHOTO ?? '4032x3024';

function makePhotos(dir: string): string[] {
  mkdirSync(dir, { recursive: true });
  const files: string[] = [];
  for (let i = 0; i < PHOTOS; i++) {
    const f = join(dir, `photo-${PHOTO}-${i}.jpg`);
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=s=${PHOTO}:r=1,hue=h=${(i * 37) % 360},noise=alls=35:allf=u:all_seed=${i + 1}`,
      '-frames:v',
      '1',
      '-q:v',
      '3',
      f,
    ]);
    files.push(f);
  }
  return files;
}

function photoSlide(s: number, media: string[]) {
  const pick = (k: number) => media[(s * PER_SLIDE + k) % media.length]!;
  const objects: Record<string, unknown>[] = [
    {
      id: `p${s}-bg`,
      type: 'image',
      box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
      mediaId: pick(0),
      fit: 'cover',
      opacity: 1,
      radius: 0,
    },
  ];
  for (let k = 1; k < PER_SLIDE; k++)
    objects.push({
      id: `p${s}-t${k}`,
      type: 'image',
      box: {
        x: 60 + ((k - 1) % 4) * 460,
        y: 330 + Math.floor((k - 1) / 4) * 360,
        w: 420,
        h: 320,
        rotation: 0,
      },
      mediaId: pick(k),
      fit: 'cover',
      opacity: 1,
      radius: 12,
    });
  objects.push({
    id: `p${s}-title`,
    type: 'text',
    box: { x: 80, y: 60, w: 1760, h: 200, rotation: 0 },
    text: `Photo slide ${s + 1}`,
    style: { ...DEFAULT_LYRIC_STYLE },
    opacity: 1,
  });
  return { id: `ps${s}`, objects };
}

type Go = { cue: number; at: number; phase: string };

test('B1 phase 0: live-draw cost and worker load at 1080 on a photo-heavy deck', async ({ context }) => {
  test.setTimeout(1_800_000);
  const run = Number(process.env.P0_RUN ?? 0);
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_FONTS_DIR = process.env.ORDO_FONTS_DIR ?? '/usr/share/fonts';
  hub.env.ORDO_PRERENDER = 'on';
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const health = await apiJson<Record<string, unknown>>(a, 'health');
    const files = makePhotos(join(OUT, 'photos'));
    const media: string[] = [];
    for (const f of files) media.push((await uploadMedia(a, f, 'image/jpeg')).id);
    const slides = Array.from({ length: SLIDES }, (_, s) => photoSlide(s, media));
    const deck = await apiJson<{ id: string }>(a, 'presentations', {
      post: presentationBody('Phase 0 photos', slides),
    });
    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: { name: 'Phase 0', items: [{ id: 'photos', kind: 'presentation', presentationId: deck.id }] },
    });
    let evN = 0;
    const event = (e: Record<string, unknown>) =>
      apiJson(a, 'live/events', { post: { id: `p0-${Date.now()}-${evN++}`, event: e } });
    await event({ k: 'goLive', playlistId: pl.id });
    const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
    const o = outs.find((x) => x.hostIndex === 1 && x.kind !== 'stage')!;
    const p = await roleWindow(
      context,
      PORT,
      o,
      { width: 1920, height: 1080 },
      'test=1&renderer=2d&res=1920x1080',
    );
    await cacheReady(p);
    await p.bringToFront();

    const frames = new Set<number>();
    const tel = () =>
      p.evaluate(() =>
        (window as unknown as { __ordo: { telemetry(): Record<string, unknown> } }).__ordo.telemetry(),
      );
    let polling = true;
    const poller = (async () => {
      while (polling) {
        const t = await tel().catch(() => undefined);
        for (const f of (t?.frames as number[] | undefined) ?? []) frames.add(f);
        await new Promise((r) => setTimeout(r, 500));
      }
    })();

    const gos: Go[] = [];
    let cue = 0;
    const go = async (c: number, phase: string) => {
      const at = Date.now();
      await event({ k: 'go', cueIndex: c, at });
      gos.push({ cue: c, at, phase });
      cue = c;
    };
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // A seeded walk, so every run asks for the same jumps.
    let seed = 12345 + run;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const jump = () => {
      for (;;) {
        const c = Math.floor(rnd() * SLIDES);
        if (Math.abs(c - cue) > 1) return c;
      }
    };
    const phases: { name: string; from: number; to: number }[] = [];
    const phase = async (name: string, n: number, gapMs: number, next: () => number) => {
      const from = Date.now();
      for (let i = 0; i < n; i++) {
        await go(next(), name);
        await sleep(gapMs);
      }
      await sleep(3000);
      phases.push({ name, from, to: Date.now() });
    };

    await go(0, 'start');
    await sleep(4000);
    // (A) paced jumps: the target is neither armed nor warmed, so its job is a cold live draw (B1's fallback).
    await phase('paced-jump-1500', 40, 1500, jump);
    // (B) paced Next: the usual flow, the cue armed ahead.
    await go(0, 'reset');
    await sleep(3000);
    await phase('paced-next-1500', 25, 1500, () => (cue + 1) % SLIDES);
    // (C) rapid Next and rapid jumps (arm L style rapid GOs), two spacings.
    await phase('rapid-next-300', 40, 300, () => (cue + 1) % SLIDES);
    await phase('rapid-jump-300', 40, 300, jump);
    await phase('rapid-next-150', 40, 150, () => (cue + 1) % SLIDES);
    await phase('rapid-jump-150', 40, 150, jump);

    polling = false;
    await poller;
    const t = await tel();
    const log = (t.p0log as unknown[]) ?? [];
    expect(log.length).toBeGreaterThan(100);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(
      join(OUT, `run-${run}.json`),
      JSON.stringify({
        run,
        photo: PHOTO,
        hubHealth: health,
        gos,
        phases,
        frames: [...frames].sort((x, y) => x - y),
        lanes: t.lanes,
        rasterMs: t.rasterMs,
        log,
      }),
    );
  } finally {
    hub.kill();
  }
});
