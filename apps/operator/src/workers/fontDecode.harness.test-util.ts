/// <reference lib="webworker" />
/**
 * Test harness (C4 deepen, track B; `apps/hub/test/font-decode.browser.test.ts`): a dedicated worker standing in for
 * the import worker, so the font decode worker runs nested as it does in the operator. It decodes parts with the real
 * client (`fontDecodeClient.ts`) and the real worker bundle (`url`), and answers what came out of each (the TrueType's
 * sha256 and fields, the refusal code, or the passing failure) and how long it took. Never shipped.
 */
import { sha256Hex } from '@ordo/importers/sha256.ts';
import { fontDecodeClient } from './fontDecodeClient.ts';

export type HarnessIn =
  | {
      t: 'decode';
      /**
       * The font decode worker's script text, one per worker started (a crashing one first, say; the last is used for
       * every later one); null is a script that cannot be loaded. Blob URLs made here: a nested worker's request is
       * not the page's to serve.
       */
      scripts: (string | null)[];
      parts: { part: string; buf: Uint8Array }[];
      timeoutMs?: number;
      /** One client for all the parts (as one parse), or a new client per part. */
      oneClient: boolean;
      /** Decode each part this many times (a fresh copy each: the part is moved to the worker). */
      repeat?: number;
    }
  | { t: 'hang'; script: string; buf: Uint8Array };

export type Outcome =
  | { ok: string; fsType: number; subset: boolean; from: string; mtx: boolean }
  | { refused: string }
  | { abandoned: string };

export type HarnessOut =
  | { t: 'decoded'; out: { outcome: Outcome; ms: number }[]; started: number }
  | { t: 'hanging' };

const post = (m: HarnessOut) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);
const urlOf = (script: string | null) =>
  script === null
    ? 'http://ordo-fonts.invalid/no-such-worker.js'
    : URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));

self.onmessage = async (ev: MessageEvent<HarnessIn>) => {
  const m = ev.data;
  if (m.t === 'hang') {
    // A decode that is under way when the page terminates this worker (it never ends on its own: no timeout).
    const url = urlOf(m.script);
    fontDecodeClient({ worker: () => new Worker(url), timeoutMs: 3_600_000 })
      .decode(m.buf, 'ppt/fonts/x.fntdata')
      .catch(() => {});
    post({ t: 'hanging' });
    return;
  }
  let started = 0;
  const urls = m.scripts.map(urlOf);
  const worker = () => new Worker(urls[Math.min(started++, urls.length - 1)]!);
  const make = () => fontDecodeClient({ worker, timeoutMs: m.timeoutMs });
  let client = make();
  const out: { outcome: Outcome; ms: number }[] = [];
  const parts = m.parts.flatMap((p) => Array.from({ length: m.repeat ?? 1 }, () => p));
  for (const p of parts) {
    if (!m.oneClient) {
      client.close();
      client = make();
    }
    const t0 = performance.now();
    let outcome: Outcome;
    try {
      const r = await client.decode(m.repeat ? p.buf.slice() : p.buf, p.part);
      outcome =
        'refused' in r
          ? { refused: r.refused }
          : { ok: sha256Hex(r.ttf), fsType: r.fsType, subset: r.subset, from: r.from, mtx: r.mtx };
    } catch (e) {
      outcome = { abandoned: e instanceof Error ? e.message : String(e) };
    }
    out.push({ outcome, ms: performance.now() - t0 });
  }
  client.close();
  post({ t: 'decoded', out, started });
};
