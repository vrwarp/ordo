import { appendFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { type APIRequestContext, expect, test } from '@playwright/test';
import { HOLD_BOUND_MS } from '../apps/output/src/picture-contract.ts';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/index.ts';
import { snap } from './armhelpers.ts';
import { armHGate, type HClass, classifyGo } from './armh-classify.ts';
import { presentationBody } from './bakefixtures.ts';
import { quantile } from './flipring.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { pictureArms } from './prerender-arms.ts';
import { apiJson, cacheReady, type OutputRec, roleWindow } from './pptxlive.ts';
import { type SeedApi, seedPicture } from './prerender-seed.ts';

/**
 * B1 arm H on a hub WITH LibreOffice (rebuild plan "Arm H design", guidance 18, 23 step 4, 79): "the first GO with no
 * picture flips as on time as the base's". One run is ONE variant for its whole life (`ARMH_VARIANT`; never on and
 * off paired in one run, so shared noise cannot cancel a defect), measured over WINDOWS sequential windows of
 * GOS_PER_WINDOW GOs, each after a quiet pause. The deck alternates pictured slides (a seeded 1920 picture of
 * noise) and plain slides (no pre-render: the base path), so every plain GO's next cue is a pictured one whose
 * picture is prepared during it (hypothesis H1).
 *
 * Per GO: hold = the ring's first flip of the cue at or after the link's receipt (trace 'go' mono) minus that
 * receipt (both monoNow, one page). A GO is late when it never flipped before the next GO or its hold is above
 * HOLD_BOUND_MS (owner-pinned 183.3). Every late GO is attributed (armh-classify.ts) and the per-variant ledger line
 * is appended to `ARMH_LEDGER` when set. Gate (armHGate, owner Q140): no late PLAIN GO (blocking; @nightly on this
 * hub, Q124.a); the plain P50/P99 and their split by the cue a GO leaves are printed as evidence, not judged (the
 * render-side composite of the outgoing picture stays deferred, Q118/O1, on the post-B1 list).
 *
 * Variants (the output's `?h=` and `?picture=off`, test mode): off (a: the base path), on (shipping), order (b),
 * nonext (c), norows (d: the deck is not seeded), admit (e), nofill (g), defer (C1-int: the next cue's arm, its
 * stand-in included, held ADMIT_WINDOW_MS after each GO). Reconstructed: the cadence (GAP_MS), the window shape and
 * the deck; listed in the PR.
 */

const PORT = portOf('prerender-lo', 0);
const VARIANT = process.env.ARMH_VARIANT ?? 'on';
const RUN = process.env.ARMH_RUN ?? `${VARIANT}-${Date.now()}`;
const LEDGER = process.env.ARMH_LEDGER;
const SLIDES = 20;
const WINDOWS = Number(process.env.ARMH_WINDOWS ?? 10);
const GOS_PER_WINDOW = SLIDES - 1;
/** RECONSTRUCTION: the GO cadence of a paced Next, and the quiet before each window. */
const GAP_MS = 350;
const QUIET_MS = 2000;

const VARIANTS: Record<string, { q: string; seed: boolean; armH: string }> = {
  off: { q: '&picture=off', seed: true, armH: '' },
  on: { q: '', seed: true, armH: '' },
  order: { q: '&h=order', seed: true, armH: 'order' },
  nonext: { q: '&h=nonext', seed: true, armH: 'nonext' },
  norows: { q: '', seed: false, armH: '' },
  admit: { q: '&h=admit', seed: true, armH: 'admit' },
  nofill: { q: '&h=nofill', seed: true, armH: 'nofill' },
  defer: { q: '&h=defer', seed: true, armH: 'defer' },
};

/**
 * The deck (`ARMH_DECK`): 'alt' (default) alternates pictured and plain slides, so every plain GO leaves a pictured
 * cue AND arms a pictured one; 'pairs' (continuation 3) is pictured, pictured, plain, plain, ...: a plain GO either
 * leaves a pictured cue and arms a plain one (cues 2, 6, ...) or leaves a plain cue and arms a pictured one (3, 7,
 * ...), so the summary's split tells the outgoing picture's cost from the next cue's.
 */
const DECK = process.env.ARMH_DECK ?? 'alt';
if (DECK !== 'alt' && DECK !== 'pairs') throw new Error(`ARMH_DECK ${DECK} is neither alt nor pairs`);
const pictured = (s: number) => (DECK === 'pairs' ? s % 4 < 2 : s % 2 === 0);

function slide(s: number) {
  return {
    id: `hs${s}`,
    objects: [
      {
        id: `ht${s}`,
        type: 'text',
        box: { x: 120, y: 340, w: 1680, h: 400, rotation: 0 },
        text: `${pictured(s) ? 'Pictured' : 'Plain'} slide ${s + 1}`,
        style: { ...DEFAULT_LYRIC_STYLE },
        opacity: 1,
      },
    ],
    ...(pictured(s) ? { prerender: { why: ['count'], live: [] } } : {}),
  };
}

type Row = {
  idx: number;
  cue: number;
  hasRow: boolean;
  hold: number | null;
  /** The link's part: receipt to the send of the cue's flip (trace 'flip'); null when not traced. */
  linkMs: number | null;
  late: boolean;
  cls: HClass | 'ok';
  why: string;
};

const pct = (xs: number[], q: number) => (xs.length ? quantile(xs, q) : Number.NaN);

/**
 * Timing arms record no screencast (JoinFix, O11): Playwright's trace screenshots make the GPU process composite
 * every frame in software, about 77 % of one core on a 2-CPU runner (Chrome trace: VizCompositorThread), which
 * starved the asset and render threads (tasks of 80-117 ms wall at 20-25 ms CPU) and showed as beat gaps of
 * 140-250 ms and missed frames. The trace keeps its actions and snapshots for a failure.
 */
test.use({ trace: { mode: 'retain-on-failure', screenshots: false, snapshots: true } });

/**
 * The B1 picture arms on the hub WITH LibreOffice (e2e/prerender-arms.ts), every one @nightly (Q124.a: nightly.yml
 * runs them at retries 0 on two CPUs); their own hub on this row's port 1. Arm H stays last in this file.
 */
pictureArms({ lo: true, port: portOf('prerender-lo', 1), title: 'B1 pictures, hub with LibreOffice' });

test.describe('B1 arm H, hub with LibreOffice', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only (the B1 output arms)');

  test(`arm H: the first GO with no picture flips as on time as the base's (variant ${VARIANT}) @nightly`, async ({
    context,
  }) => {
    test.setTimeout(900_000);
    const v = VARIANTS[VARIANT];
    if (!v) throw new Error(`ARMH_VARIANT ${VARIANT} is none of ${Object.keys(VARIANTS).join(', ')}`);
    const hub = HubProcess.fresh(PORT);
    hub.env.ORDO_PRERENDER = 'on';
    await hub.start();
    let api: APIRequestContext | undefined;
    try {
      api = await hubApi(PORT);
      const a = api;
      const health = await apiJson<{ prerender?: string; libreoffice?: unknown }>(a, 'health');
      if (health.prerender !== 'on') throw new Error(`hub /health prerender is ${health.prerender}, not on`);
      const deck = await apiJson<{ id: string }>(a, 'presentations', {
        post: presentationBody(
          'B1 arm H',
          Array.from({ length: SLIDES }, (_, s) => slide(s)),
        ),
      });
      if (v.seed)
        for (let s = 0; s < SLIDES; s++) {
          if (!pictured(s)) continue;
          const r = await seedPicture(a as unknown as SeedApi, deck.id, {
            size: 1920,
            slideId: `hs${s}`,
            rgb: [(s * 37) % 200, 70, 140],
            noise: 0.35,
          });
          if (!r.ok) throw new Error(`seeding slide ${s}: ${r.status} ${r.message}`);
        }
      const pl = await apiJson<{ id: string }>(a, 'playlists', {
        post: { name: 'B1 arm H', items: [{ id: 'deck', kind: 'presentation', presentationId: deck.id }] },
      });
      let evN = 0;
      const event = (e: Record<string, unknown>) =>
        apiJson(a, 'live/events', { post: { id: `h-${Date.now()}-${evN++}`, event: e } });
      await event({ k: 'goLive', playlistId: pl.id });
      const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
      const out = outs.find((x) => x.hostIndex === 1 && x.kind !== 'stage')!;
      const p = await roleWindow(
        context,
        PORT,
        out,
        { width: 1920, height: 1080 },
        `test=1&renderer=2d&res=1920x1080${v.q}`,
      );
      await cacheReady(p);
      await p.bringToFront();
      const tel = await p.evaluate(() =>
        (window as unknown as { __ordo: { telemetry(): Record<string, unknown> } }).__ordo.telemetry(),
      );
      // The variant really applied (the top risk: a toggle that silently did nothing).
      expect(String(tel.armH ?? ''), 'the output echoes the variant').toBe(v.armH);
      const sent: number[] = [];
      const go = async (cue: number) => {
        sent.push(cue);
        await event({ k: 'go', cueIndex: cue, at: Date.now() });
      };
      const t0 = Date.now();
      for (let w = 0; w < WINDOWS; w++) {
        await go(0);
        await p.waitForTimeout(QUIET_MS);
        for (let c = 1; c <= GOS_PER_WINDOW; c++) {
          await go(c);
          await p.waitForTimeout(GAP_MS);
        }
      }
      await p.waitForTimeout(1500);
      const s = await snap(p, 'H');
      const windowMs = Date.now() - t0;
      // Guards before any verdict: one 'go' record per GO sent, and the ring recorded flips (else nothing is measured).
      expect(
        s.gos.map((g) => g.cue),
        'one go record per GO sent, in order',
      ).toEqual(sent);
      const flips = s.ring.records.filter((r) => r.kind === 'flip');
      expect(flips.length, 'the ring recorded flips').toBeGreaterThan(sent.length / 2);
      const rows: Row[] = [];
      for (let i = 0; i < s.gos.length; i++) {
        const g = s.gos[i]!;
        const next = s.gos[i + 1]?.mono ?? Number.POSITIVE_INFINITY;
        const f = flips.find((r) => r.cue === g.cue && r.at >= g.mono && r.at < next);
        const hold = f ? f.at - g.mono : null;
        const hasRow = v.seed && pictured(g.cue);
        const late = hold === null || hold > HOLD_BOUND_MS;
        let cls: HClass | 'ok' = 'ok';
        let why = '';
        if (late) {
          const at = classifyGo({ go: g, flipAt: f ? f.at : null, hasRow }, s.trace, s.ring);
          cls = at.cls;
          why = at.why;
        }
        const sentFlip = s.trace.records.find(
          (r) => r.kind === 'flip' && r.cue === g.cue && r.mono >= g.mono && r.mono < next,
        );
        const linkMs = sentFlip ? sentFlip.mono - g.mono : null;
        rows.push({ idx: i, cue: g.cue, hasRow, hold, linkMs, late, cls, why });
      }
      // The first GO of the window opens it (a jump back to cue 0): judged, but the gate is on plain GOs.
      const plain = rows.filter((r) => !pictured(r.cue));
      const pic = rows.filter((r) => pictured(r.cue));
      const holds = (xs: Row[]) => xs.flatMap((r) => (r.hold === null ? [] : [r.hold]));
      const linkOf = (xs: Row[]) => xs.flatMap((r) => (r.linkMs === null ? [] : [r.linkMs]));
      const renderOf = (xs: Row[]) =>
        xs.flatMap((r) => (r.linkMs === null || r.hold === null ? [] : [r.hold - r.linkMs]));
      if (process.env.ARMH_DUMP)
        writeFileSync(
          process.env.ARMH_DUMP,
          JSON.stringify({ gos: s.gos, trace: s.trace.records, ring: s.ring.records }),
        );
      function splitByPrev() {
        const leaving = (pic: boolean) => plain.filter((r) => r.cue > 0 && pictured(r.cue - 1) === pic);
        const o: Record<string, number> = {};
        for (const [k, xs] of [
          ['afterPic', leaving(true)],
          ['afterPlain', leaving(false)],
        ] as const) {
          if (!xs.length) continue;
          o[`plain_${k}_n`] = xs.length;
          o[`plain_${k}_P50`] = +pct(holds(xs), 0.5).toFixed(1);
          o[`plain_${k}_P99`] = +pct(holds(xs), 0.99).toFixed(1);
          o[`plain_${k}_renderP50`] = +pct(renderOf(xs), 0.5).toFixed(1);
          o[`plain_${k}_renderP99`] = +pct(renderOf(xs), 0.99).toFixed(1);
        }
        return o;
      }
      const classes: Record<string, number> = {};
      for (const r of rows) if (r.late) classes[r.cls] = (classes[r.cls] ?? 0) + 1;
      const lateRows = rows.filter((r) => r.late);
      const summary = {
        ts: new Date().toISOString(),
        build: execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim(),
        variant: VARIANT,
        run: RUN,
        cpus: process.env.ARMH_CPUS ?? '',
        hub: 'lo',
        load1: Number(execFileSync('cat', ['/proc/loadavg']).toString().split(' ')[0]),
        compositor: s.compositor,
        gos: rows.length,
        windowMs,
        latePlain: plain.filter((r) => r.late).length,
        latePictured: pic.filter((r) => r.late).length,
        plainP50: +pct(holds(plain), 0.5).toFixed(1),
        plainP99: +pct(holds(plain), 0.99).toFixed(1),
        plainMax: +Math.max(...holds(plain)).toFixed(1),
        picturedP99: +pct(holds(pic), 0.99).toFixed(1),
        // The plain hold split: the link's part (receipt to the flip's send) and the renderer's (send to presented).
        plainLinkP50: +pct(linkOf(plain), 0.5).toFixed(1),
        plainLinkP99: +pct(linkOf(plain), 0.99).toFixed(1),
        plainRenderP50: +pct(renderOf(plain), 0.5).toFixed(1),
        plainRenderP99: +pct(renderOf(plain), 0.99).toFixed(1),
        picturedMax: +Math.max(...holds(pic)).toFixed(1),
        deck: DECK,
        // The plain GOs by the cue they leave (the one before: pictured or plain), whole hold and renderer's part.
        ...splitByPrev(),
        classes,
        dropped: s.trace.dropped + s.ring.dropped,
        stallRuns: s.ring.records.filter((r) => r.kind === 'stall-run').length,
      };
      console.log(`arm H ${JSON.stringify(summary)}`);
      for (const r of lateRows)
        console.log(
          `  late GO #${r.idx} cue ${r.cue} (${r.hasRow ? 'pictured' : 'plain'}): ${r.hold === null ? 'never flipped' : `${r.hold.toFixed(1)} ms`} ${r.cls} ${r.why}`,
        );
      // The tail, attributed whether late or not: the five slowest plain GOs (Step 0 reads causes from it).
      const tail = plain
        .filter((r) => r.hold !== null)
        .sort((x, y) => y.hold! - x.hold!)
        .slice(0, 5)
        .map((r) => {
          const g = s.gos[r.idx]!;
          const f = flips.find((x) => x.cue === g.cue && x.at >= g.mono)!;
          const at = classifyGo({ go: g, flipAt: f.at, hasRow: r.hasRow }, s.trace, s.ring);
          return {
            cue: r.cue,
            hold: +r.hold!.toFixed(1),
            link: r.linkMs === null ? null : +r.linkMs.toFixed(1),
            cls: at.cls,
          };
        });
      const tailClasses: Record<string, number> = {};
      for (const x of tail) tailClasses[x.cls] = (tailClasses[x.cls] ?? 0) + 1;
      console.log(`  slowest plain GOs: ${JSON.stringify(tail)}`);
      Object.assign(summary, { tail: tail.map((x) => [x.hold, x.link, x.cls]), tailClasses });
      if (LEDGER) appendFileSync(LEDGER, `${JSON.stringify(summary)}\n`);
      // Q140: the gate blocks only on late plain GOs; the P50/P99 split above is printed evidence.
      const gate = armHGate(
        rows.map((r) => ({ idx: r.idx, cue: r.cue, hold: r.hold, pictured: pictured(r.cue) })),
      );
      console.log(
        `  gate (Q140): ${gate.blocking.length} late plain GOs; plain P50 ${gate.plainP50.toFixed(1)} P99 ${gate.plainP99.toFixed(1)} ms (evidence, not judged)`,
      );
      expect(gate.blocking, 'plain GOs over the hold bound').toEqual([]);
    } finally {
      await api?.dispose();
      hub.kill();
    }
  });
});
