/**
 * C4 deepen (track B): the operator's font decode worker (`apps/operator/src/workers/fontDecode.worker.ts`, bundled)
 * in headless Chromium, nested in a dedicated worker as the import worker nests it, driven by the real client
 * (`fontDecodeClient.ts`, through `fontDecode.harness.test-util.ts`):
 * - parity: every test variant, every distinct golden embedded font part, the hostile parts and 240 seeded mutations
 *   decode in the browser to the bytes (sha256), fsType, subset and kind the hub's decoder makes in Node, or are
 *   refused with the same code;
 * - recovery: a face past its time terminates the worker and gives up, and the next decode starts a new worker that
 *   decodes; a worker that fails to start or throws gives up the same way and the next decode works;
 * - terminating the import worker stops its nested decode worker (spec-B C5), here in Chromium.
 * Chromium is tools/find-chromium.ts's: skipped when none is found, a failure under CI. WebKit and Firefox are not run
 * here (not installed in this environment).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { eotTask } from '@ordo/importers/fonts/eot.ts';
import {
  ctfPrefix,
  eotOf,
  lzcompEncode,
  mtxOf,
  nameBomb,
  pushBombGlyph,
  repeated,
  withNameTable,
} from '@ordo/importers/fonts/hostile.test-util.ts';
import { readZip } from '@ordo/importers/zip.ts';
import { describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import { GOLDEN_FONT_DECKS } from './eotCharacter.ts';
import { eotVariants, MONO } from './eotVariants.ts';

const root = resolve(import.meta.dirname, '../../..');
const workers = join(root, 'apps/operator/src/workers');
const ORIGIN = 'http://ordo-fonts.test';

type Esbuild = { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> };
async function loadEsbuild(): Promise<Esbuild> {
  const name = 'esbuild';
  try {
    return (await import(name)) as Esbuild;
  } catch {
    const fromOutput = createRequire(join(root, 'apps/output/package.json'));
    return (await import(createRequire(fromOutput.resolve('vite')).resolve(name))) as Esbuild;
  }
}

async function bundle(entry: string): Promise<string> {
  const esbuild = await loadEsbuild();
  const r = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    absWorkingDir: root,
    logLevel: 'silent',
  });
  return r.outputFiles[0]!.text;
}

type Outcome =
  | { ok: string; fsType: number; subset: boolean; from: string; mtx: boolean }
  | { refused: string }
  | { abandoned: string };
type Decoded = { out: { outcome: Outcome; ms: number }[]; started: number };

/** What the hub's decoder makes of a part in Node (the task the pool runs). */
function inNode(buf: Uint8Array, part: string): Outcome {
  const o = eotTask({ buf, part });
  if ('refused' in o) return { refused: o.refused };
  return {
    ok: createHash('sha256').update(o.ttf).digest('hex'),
    fsType: o.fsType,
    subset: o.subset,
    from: o.from,
    mtx: o.mtx,
  };
}

async function goldenParts(): Promise<{ part: string; buf: Uint8Array }[]> {
  const seen = new Set<string>();
  const out: { part: string; buf: Uint8Array }[] = [];
  for (const deck of GOLDEN_FONT_DECKS) {
    const z = await readZip(new Uint8Array(readFileSync(deck)));
    for (const [name, b] of z) {
      if (!/^ppt\/fonts\//.test(name)) continue;
      const h = createHash('sha256').update(b).digest('hex');
      if (seen.has(h)) continue;
      seen.add(h);
      out.push({ part: name, buf: new Uint8Array(b) });
    }
  }
  return out;
}

function hostileParts(): { name: string; part: string; buf: Uint8Array }[] {
  const block = (unit: number[], n: number) =>
    lzcompEncode(repeated(new Uint8Array(0), new Uint8Array(unit), Math.floor(n / unit.length)));
  const BLOCK = 2 ** 24 - 16;
  const { record, push } = pushBombGlyph();
  const glyphs = Math.floor(BLOCK / push.length);
  const ctf = lzcompEncode(repeated(ctfPrefix(glyphs, record), record, glyphs));
  const mono = new Uint8Array(readFileSync(MONO));
  return [
    {
      name: 'LZCOMP bomb (3 × 16 MiB)',
      part: 'ppt/fonts/bomb1.fntdata',
      buf: eotOf(mtxOf(block([1, 2, 3, 4], BLOCK), block([5, 6, 7, 8], BLOCK), block([9, 9], BLOCK)), {
        flags: 0x4,
      }),
    },
    {
      name: 'CTF push amplification',
      part: 'ppt/fonts/bomb2.fntdata',
      buf: eotOf(mtxOf(ctf, lzcompEncode(repeated(new Uint8Array(0), push, glyphs))), { flags: 0x4 }),
    },
    {
      name: 'name-table bomb in a face',
      part: 'ppt/fonts/bomb3.fntdata',
      buf: eotOf(withNameTable(mono, nameBomb())),
    },
  ];
}

/** Flip one byte of `b` at `at` (a mutation). */
let flipSeed = 0x51;
function flip(b: Uint8Array, at: number): void {
  flipSeed = (Math.imul(flipSeed, 1103515245) + 12345) & 0x7fffffff;
  b[at] = (b[at] ?? 0) ^ (1 + (flipSeed % 255));
}

function mutations(bases: Uint8Array[], n: number): { part: string; buf: Uint8Array }[] {
  let seed = 0x0b0f;
  const rnd = (k: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((seed / 0x80000000) * k);
  };
  const out: { part: string; buf: Uint8Array }[] = [];
  for (let i = 0; i < n; i++) {
    let b = bases[i % bases.length]!.slice();
    switch (i % 4) {
      case 0:
        b = b.slice(0, rnd(b.length));
        break;
      case 1:
        for (let k = 1 + rnd(8); k > 0; k--) flip(b, rnd(Math.min(300, b.length)));
        break;
      case 2:
        for (let k = 1 + rnd(16); k > 0; k--) flip(b, rnd(b.length));
        break;
      default:
        new DataView(b.buffer).setUint32(rnd(b.length - 4), 0xffffff00 + rnd(255));
    }
    out.push({ part: 'ppt/fonts/font1.fntdata', buf: b });
  }
  return out;
}

const executablePath = await findChromium();

/** The nested workers' scripts by name (`decode` is the bundled font decode worker). */
const scripts: Record<string, string> = {
  crashAtStart: 'throw new Error("the worker failed to start");',
  crashOnMessage: 'self.onmessage = () => { throw new Error("the worker crashed"); };',
  spin: 'self.onmessage = () => { for (;;) {} };',
};

describe.skipIf(!executablePath || !existsSync(MONO))(
  'the font decode worker in headless Chromium (C4 deepen)',
  () => {
    async function withPage<T>(
      run: (p: {
        decode: (
          scripts: (string | null)[],
          parts: { part: string; buf: Uint8Array }[],
          o?: { timeoutMs?: number; oneClient?: boolean; repeat?: number },
        ) => Promise<Decoded>;
        page: import('@playwright/test').Page;
      }) => Promise<T>,
    ): Promise<T> {
      const [decoder, harness] = await Promise.all([
        bundle(join(workers, 'fontDecode.worker.ts')),
        bundle(join(workers, 'fontDecode.harness.test-util.ts')),
      ]);
      const files: Record<string, string> = {
        '/': '<!doctype html><html><body></body></html>',
        '/harness.js': harness,
      };
      scripts.decode = decoder;
      let inputs = new Uint8Array(0);
      const { chromium } = await import('@playwright/test');
      const browser = await chromium.launch({ headless: true, executablePath });
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('crash', () => errors.push('the page crashed'));
        await page.route(`${ORIGIN}/**`, (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path === '/inputs.bin') return route.fulfill({ body: Buffer.from(inputs) });
          const body = files[path];
          if (body === undefined) return route.fulfill({ status: 404 });
          return route.fulfill({
            body,
            contentType: path.endsWith('.js') ? 'text/javascript' : 'text/html',
          });
        });
        await page.goto(`${ORIGIN}/`);
        const decode = async (
          names: (string | null)[],
          parts: { part: string; buf: Uint8Array }[],
          o: { timeoutMs?: number; oneClient?: boolean; repeat?: number } = {},
        ): Promise<Decoded> => {
          const total = parts.reduce((n, p) => n + p.buf.length, 0);
          inputs = new Uint8Array(total);
          const index: { part: string; at: number; len: number }[] = [];
          let at = 0;
          for (const p of parts) {
            inputs.set(p.buf, at);
            index.push({ part: p.part, at, len: p.buf.length });
            at += p.buf.length;
          }
          return page.evaluate(
            async ({ scripts, index, timeoutMs, oneClient, repeat }) => {
              const all = new Uint8Array(await (await fetch('/inputs.bin')).arrayBuffer());
              const parts = index.map((x) => ({ part: x.part, buf: all.slice(x.at, x.at + x.len) }));
              const w = new Worker('/harness.js');
              try {
                return await new Promise<Decoded>((ok, fail) => {
                  w.onmessage = (ev) => ok(ev.data);
                  w.onerror = (e) => fail(new Error(e.message));
                  w.postMessage({
                    t: 'decode',
                    scripts,
                    parts,
                    timeoutMs,
                    oneClient,
                    repeat,
                  });
                });
              } finally {
                w.terminate();
              }
            },
            {
              scripts: names.map((n) => (n === null ? null : scripts[n]!)),
              index,
              timeoutMs: o.timeoutMs,
              oneClient: o.oneClient ?? true,
              repeat: o.repeat,
            },
          );
        };
        const out = await run({ decode, page });
        expect(errors).toEqual([]);
        return out;
      } finally {
        await browser.close();
      }
    }

    it('decodes every font fixture, hostile part and mutation as the hub’s decoder does in Node', async () => {
      const variants = eotVariants().map((v) => ({ name: v.name, part: v.part, buf: v.buf }));
      const golden = GOLDEN_FONT_DECKS.every((p) => existsSync(p)) ? await goldenParts() : [];
      const hostile = hostileParts();
      const muts = mutations(
        [...variants.slice(1, 6).map((v) => v.buf), ...golden.slice(0, 3).map((g) => g.buf), hostile[1]!.buf],
        240,
      );
      const parts = [...variants, ...golden, ...hostile, ...muts];
      const want = parts.map((p) => inNode(p.buf, p.part));
      // In parses of at most EMBEDDED_FONT_LIMITS.parts (64) faces, one worker each, as the import worker runs them.
      const got = await withPage(async ({ decode }) => {
        const all: Decoded = { out: [], started: 0 };
        for (let i = 0; i < parts.length; i += 64) {
          const r = await decode(['decode'], parts.slice(i, i + 64));
          expect(r.started, 'one worker for the whole parse').toBe(1);
          all.out.push(...r.out);
          all.started += r.started;
        }
        return all;
      });
      expect(got.out).toHaveLength(parts.length);
      got.out.forEach((g, i) => {
        const what = i < variants.length ? variants[i]!.name : `part ${i}`;
        expect(g.outcome, what).toEqual(want[i]);
      });
      const faces = want.filter((w) => 'ok' in w).length;
      const codes = new Set(want.flatMap((w) => ('refused' in w ? [w.refused] : [])));
      const hostileMs = got.out.slice(variants.length + golden.length, variants.length + golden.length + 3);
      console.log(
        `font decode worker in Chromium: ${parts.length} parts (${variants.length} variants, ${golden.length} golden, ` +
          `${hostile.length} hostile, ${muts.length} mutations): ${faces} faces, refusals ${[...codes].join(', ')}; ` +
          `hostile ${hostile.map((h, i) => `${h.name} ${Math.round(hostileMs[i]!.ms)} ms`).join(', ')}; ` +
          `slowest mutation ${Math.round(Math.max(...got.out.slice(-muts.length).map((o) => o.ms)))} ms`,
      );
      expect(faces).toBeGreaterThan(10);
      expect(codes.size).toBeGreaterThanOrEqual(4);
      // The per-face bound the product holds (the hub's 20 s); each hostile part ends far inside it.
      for (const h of hostileMs) expect(h.ms).toBeLessThan(10_000);
      if (GOLDEN_FONT_DECKS.length) expect(golden.length).toBe(16);
    }, 300_000);

    it.skipIf(!GOLDEN_FONT_DECKS.length || !GOLDEN_FONT_DECKS.every((p) => existsSync(p)))(
      'one parse of 64 faces of the largest golden part (21 MB each) in one worker: no growth, no crash',
      async () => {
        const big = (await goldenParts()).reduce((a, b) => (b.buf.length > a.buf.length ? b : a));
        expect(big.buf.length).toBeGreaterThan(20_000_000);
        const want = inNode(big.buf, big.part);
        const got = await withPage(({ decode }) => decode(['decode'], [big], { repeat: 64 }));
        expect(got.started).toBe(1);
        expect(got.out).toHaveLength(64);
        for (const o of got.out) expect(o.outcome).toEqual(want);
        const ms = got.out.map((o) => o.ms);
        const first = ms.slice(0, 8).reduce((a, b) => a + b) / 8;
        const last = ms.slice(-8).reduce((a, b) => a + b) / 8;
        console.log(
          `64 decodes of a ${(big.buf.length / 2 ** 20).toFixed(1)} MiB part in one worker: first 8 ${first.toFixed(0)} ms, ` +
            `last 8 ${last.toFixed(0)} ms, slowest ${Math.max(...ms).toFixed(0)} ms, total ${(ms.reduce((a, b) => a + b) / 1000).toFixed(1)} s`,
        );
        // Each face well inside the hub's 20 s; the worker does not slow down as a parse goes on (no build-up).
        expect(Math.max(...ms)).toBeLessThan(20_000);
        expect(last).toBeLessThan(3 * first + 200);
      },
      300_000,
    );

    it('a face past its time terminates the worker and gives up; the next face starts a new worker and decodes', async () => {
      const slow = hostileParts()[1]!; // about 1 s to decode
      const mono = eotVariants()[2]!;
      const got = await withPage(({ decode }) =>
        decode(['decode'], [slow, mono], { timeoutMs: 150, oneClient: true }),
      );
      expect(got.out[0]!.outcome).toEqual({ abandoned: 'embedded fonts: timeout' });
      expect(got.out[0]!.ms).toBeLessThan(900);
      expect(got.out[1]!.outcome).toEqual(inNode(mono.buf, mono.part));
      expect(got.started).toBe(2);
    }, 120_000);

    it('a worker that fails to start, or throws on a face, gives up; the next decode works', async () => {
      const mono = eotVariants()[2]!;
      const want = inNode(mono.buf, mono.part);
      const r = await withPage(async ({ decode }) => ({
        atStart: await decode(['crashAtStart', 'decode'], [mono, mono]),
        onMessage: await decode(['crashOnMessage', 'decode'], [mono, mono]),
        missing: await decode([null, 'decode'], [mono, mono]),
      }));
      for (const [what, got] of Object.entries(r)) {
        expect(got.out[0]!.outcome, what).toMatchObject({
          abandoned: expect.stringMatching(/^embedded fonts: /),
        });
        expect(got.out[1]!.outcome, what).toEqual(want);
        expect(got.started, what).toBe(2);
      }
    }, 120_000);

    it('terminating the import worker stops the decode worker nested in it (spec-B C5)', async () => {
      const closed = await withPage(async ({ page }) => {
        const seen: string[] = [];
        const gone: string[] = [];
        page.on('worker', (w) => {
          seen.push(w.url());
          w.on('close', () => gone.push(w.url()));
        });
        await page.evaluate(async (script) => {
          const w = new Worker('/harness.js');
          await new Promise<void>((ok) => {
            w.onmessage = () => ok();
            w.postMessage({ t: 'hang', script, buf: new Uint8Array(8) });
          });
          // The nested worker is spinning on the face; the page gives up on the parse.
          await new Promise((r) => setTimeout(r, 300));
          w.terminate();
        }, scripts.spin!);
        await page.waitForTimeout(1000);
        return { seen, gone };
      });
      expect(
        closed.seen.filter((u) => u.startsWith('blob:')),
        'the nested worker is seen',
      ).toHaveLength(1);
      expect(closed.gone.sort()).toEqual(closed.seen.sort());
    }, 60_000);
  },
);
