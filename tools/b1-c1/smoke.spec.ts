import { expect, test } from '@playwright/test';
import { DEFAULT_LYRIC_STYLE } from '../../packages/domain/src/index.ts';
import { snap } from '../../e2e/armhelpers.ts';
import { presentationBody } from '../../e2e/bakefixtures.ts';
import { HubProcess } from '../../e2e/hubproc.ts';
import { hubApi } from '../../e2e/linkhelpers.ts';
import { apiJson, cacheReady, type OutputRec, roleWindow, settledOn } from '../../e2e/pptxlive.ts';

/**
 * B1 Track C1 acceptance smoke (docs/design/29-b1/rebuild-plan.md Track C1): one output at 1920x1080 in test mode,
 * a hub that says pictures are on (ORDO_PRERENDER=on, so the link's gate is open and the asset worker is watched),
 * a synthetic text deck, 40 GOs at 150 ms (rapid Next) and 40 jumps at 150 ms. Asserts that the output follows
 * (the last cue is drawn), that the link trace and the flip ring did not wrap, that the trace is valid, that no
 * watchdog stall or respawn happened, and prints the figures. Run (2 CPUs, under the heavy lock, not niced):
 *   taskset -c 0,1 pnpm exec playwright test -c tools/b1-c1/playwright.config.ts
 */

const PORT = Number(process.env.C1_PORT ?? 33927);
const SLIDES = 30;

function textSlide(s: number) {
  return {
    id: `ts${s}`,
    objects: [
      {
        id: `t${s}`,
        type: 'text',
        box: { x: 120, y: 340, w: 1680, h: 400, rotation: 0 },
        text: `Smoke slide ${s + 1}`,
        style: { ...DEFAULT_LYRIC_STYLE },
        opacity: 1,
      },
    ],
  };
}

test('B1 C1 smoke: rapid GOs at 1080 with the picture gate open', async ({ context }) => {
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_PRERENDER = 'on';
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const health = await apiJson<{ prerender?: string }>(a, 'health');
    expect(health.prerender).toBe('on');
    const deck = await apiJson<{ id: string }>(a, 'presentations', {
      post: presentationBody(
        'C1 smoke',
        Array.from({ length: SLIDES }, (_, s) => textSlide(s)),
      ),
    });
    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: { name: 'C1 smoke', items: [{ id: 'deck', kind: 'presentation', presentationId: deck.id }] },
    });
    let evN = 0;
    const event = (e: Record<string, unknown>) =>
      apiJson(a, 'live/events', { post: { id: `c1-${Date.now()}-${evN++}`, event: e } });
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
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const go = (c: number) => event({ k: 'go', cueIndex: c, at: Date.now() });
    await go(0);
    await sleep(2000);
    let cue = 0;
    const t0 = Date.now();
    for (let i = 0; i < 40; i++) {
      cue = (cue + 1) % SLIDES;
      await go(cue);
      await sleep(150);
    }
    let seed = 7;
    for (let i = 0; i < 40; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      cue = Math.floor((seed / 2147483648) * SLIDES);
      await go(cue);
      await sleep(150);
    }
    const ms = Date.now() - t0;
    await sleep(2500);
    const s = await snap(p, 'C1 smoke');
    const tel = await p.evaluate(() =>
      (window as unknown as { __ordo: { telemetry(): Record<string, unknown> } }).__ordo.telemetry(),
    );
    const kinds: Record<string, number> = {};
    for (const r of s.trace.records) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
    console.log(
      JSON.stringify({
        gosSent: 81,
        windowMs: ms,
        res: s.res,
        compositor: s.compositor,
        traceSeq: s.trace.seq,
        traceKinds: kinds,
        ringSeq: s.ring.seq,
        ringKinds: Object.fromEntries(
          ['go', 'flip', 'stall-run'].map((k) => [k, s.ring.records.filter((r) => r.kind === k).length]),
        ),
        stallRuns: s.ring.records
          .filter((r) => r.kind === 'stall-run')
          .map((r) => [r.frames, Math.round(r.maxDur)]),
        telemetry: {
          slideCue: (tel.render as { slideCue?: number } | undefined)?.slideCue,
          lanes: tel.lanes,
        },
      }),
    );
    expect(s.res).toEqual({ width: 1920, height: 1080 });
    expect(s.trace.records.filter((r) => r.kind === 'stall' || r.kind === 'respawn')).toEqual([]);
    // the output follows: the last cue is the one on screen (the test-mode marker pixel)
    await settledOn(p, cue);
    await p.close();

    // Guidance 62 T3 "production: no probe": without test mode there is no trace, ring nor chaos, and the host
    // refuses a probe. Guidance 65 T6: `?res` out of its bounds gives the default size.
    const prod = await roleWindow(context, PORT, o, { width: 1920, height: 1080 }, 'res=99999x99999');
    await prod.waitForFunction(() => !!(window as unknown as { __ordo?: unknown }).__ordo);
    const probe = await prod.evaluate(async () => {
      const w = (
        window as unknown as {
          __ordo: { trace?: unknown; ring?: unknown; chaos?: unknown; host: { trace(): Promise<unknown> } };
        }
      ).__ordo;
      const c = document.getElementById('out') as HTMLCanvasElement;
      return {
        trace: typeof w.trace,
        ring: typeof w.ring,
        chaos: typeof w.chaos,
        host: await w.host.trace().then(
          () => 'answered',
          (e: Error) => e.message,
        ),
        res: [c.width, c.height],
      };
    });
    console.log(JSON.stringify({ production: probe }));
    expect(probe).toEqual({
      trace: 'undefined',
      ring: 'undefined',
      chaos: 'undefined',
      host: 'test mode only',
      res: [1920, 1080],
    });
    await prod.close();
    // `?picture=off` with `?res` inside its bounds: that size, and no picture work in the trace
    const off = await roleWindow(
      context,
      PORT,
      o,
      { width: 1920, height: 1080 },
      'test=1&renderer=2d&picture=off&res=1280x720',
    );
    await cacheReady(off);
    await go(3);
    await settledOn(off, 3);
    const so = await snap(off, 'C1 picture=off');
    expect(so.res).toEqual({ width: 1280, height: 720 });
    expect(so.trace.records.filter((r) => r.kind !== 'go' && !(r.kind === 'flip' && r.go === 0))).toEqual([]);
  } finally {
    hub.kill();
  }
});
