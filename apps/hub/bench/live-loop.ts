/**
 * d/svc item 10.0 (0.16.0 track RB): the live loop's hold during a take-over's apply (design/29 r2b.9: 0.25 s at
 * 20 MiB, the gate 0.2 s). Report-only: `--check` exits 1 past the gate once both 10a and 10b are on.
 *
 *   pnpm --filter @ordo/hub bench:live [--mib 20] [--runs 5] [--cues on|off] [--check]
 *
 * A live service in a temporary database with a generated service of about `--mib` MiB goes live twice (the second
 * goLive is the take-over, of a copy with another name, so its rows are written); a 1 ms ticker on the loop records its longest gap while each apply runs (the worker's
 * prepare runs off the loop; its result is applied in one turn). `--cues off` runs `CUES_IN_WORKER_ON` off.
 *
 * Not measured here yet: the 20-screen hello storm's loop delay p99 (gate 5 ms; needs sockets on a ws hub, see
 * test/hello-pacing.test.ts for the pacing's own proof). The storm row is printed as not run.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lyricSlide, newId } from '@ordo/domain';
import pino from 'pino';
import { openLiveDb } from '../src/db.ts';
import type { LiveSource } from '../src/livesource.ts';
import { LiveService } from '../src/live.ts';

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? d) : d;
};
const MIB = Number(arg('mib', '20'));
const RUNS = Number(arg('runs', '5'));
const CUES = arg('cues', 'on') !== 'off';
const CHECK = process.argv.includes('--check');
const TAKEOVER_GATE_MS = 200;

/** Each slide's words, by slide. */
const objectOf = new Map<string, string>();

function bigBundle(mib: number) {
  const presentations: Record<string, unknown> = {};
  const items: unknown[] = [];
  const line = 'Amazing grace how sweet the sound that saved a wretch like me ';
  let bytes = 0;
  let k = 0;
  while (bytes < mib * 1024 * 1024) {
    const slides = Array.from({ length: 50 }, (_, i) => lyricSlide(`${k}.${i} ${line.repeat(30)}`));
    for (const s of slides) objectOf.set(s.id, s.objects[0]!.id);
    const sid = newId();
    const p = {
      id: newId(),
      rev: 1,
      title: `Song ${k}`,
      kind: 'song',
      meta: { tags: [] },
      sections: [{ id: sid, label: 'Verse 1', short: 'V1', slides }],
      arrangements: [{ id: newId(), name: 'Default', sectionIds: [sid] }],
      archived: false,
    };
    presentations[p.id] = p;
    items.push({ id: `i${k}`, kind: 'presentation', presentationId: p.id });
    bytes += JSON.stringify(p).length;
    k++;
  }
  const b = {
    playlist: { id: 'pl', rev: 1, name: 'Sunday service', items },
    presentations,
    media: {},
    files: {},
    fonts: [],
    looks: [],
    general: {},
  };
  return b;
}

/** As the hub gets a bundle: shared, so handing it to the worker copies nothing. `name`: each goLive is another copy. */
function sent(b: ReturnType<typeof bigBundle>, name: string): Uint8Array {
  const json = Buffer.from(JSON.stringify({ ...b, playlist: { ...b.playlist, name } }));
  const out = new Uint8Array(new SharedArrayBuffer(json.length));
  out.set(json);
  return out;
}

/** The loop's longest gap while `run` is pending, from a 1 ms ticker. */
async function longestGap<T>(run: () => Promise<T>): Promise<number> {
  let last = performance.now();
  let worst = 0;
  const t = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  }, 1);
  try {
    await run();
    await new Promise((r) => setImmediate(r));
  } finally {
    clearInterval(t);
  }
  return Math.max(worst, performance.now() - last);
}

const big = bigBundle(MIB);
const bundles = [sent(big, 'Early service'), sent(big, 'Sunday service')];
let asked = 0;
const source: LiveSource = {
  goLiveInputs: () => undefined,
  settings: () => ({ outputs: [], surfaces: { messagePresets: [] } }),
  async bundle(id) {
    return id === 'pl' ? { bytes: bundles[asked++ % 2]!, takenAt: 1 } : undefined;
  },
};
const OP = { role: 'operate' as const };
const holds: number[] = [];
/** What a deck costs when something first needs it, and once it was read: a word fixed, an item arranged, the next copy. */
const uses: Record<string, number[]> = {};
const timed = (name: string, run: () => void) => {
  const t = performance.now();
  run();
  (uses[name] ??= []).push(performance.now() - t);
};
for (let i = 0; i < RUNS; i++) {
  const dir = mkdtempSync(join(tmpdir(), 'ordo-bench-live-'));
  const live = new LiveService(openLiveDb(join(dir, 'live.db')), source, pino({ level: 'silent' }), {
    snapshotIntervalMs: 60_000,
    cuesInWorker: CUES,
  });
  try {
    await live.submitQueued({ k: 'goLive', playlistId: 'pl' }, OP);
    // Settled: the first service's second row is written, and nothing of the start is left to collect.
    await new Promise((r) => setTimeout(r, 200));
    const apply = Reflect.get(live, 'applyPrepared') as (...a: unknown[]) => number;
    Reflect.set(live, 'applyPrepared', (...a: unknown[]) => {
      let seq = 0;
      timed('the apply alone (parse, state, write)', () => {
        seq = apply.apply(live, a);
      });
      return seq;
    });
    holds.push(await longestGap(() => live.submitQueued({ k: 'goLive', playlistId: 'pl' }, OP)));
    const cues = live.state.cues;
    const fix = (cue: (typeof cues)[number]) => {
      const objectId = objectOf.get(cue.slideId!)!;
      return {
        k: 'slide.editText' as const,
        presentationId: cue.presentationId!,
        slideId: cue.slideId!,
        objectId,
      };
    };
    const last = cues.at(-1)!;
    const other = cues[cues.length >> 1]!;
    timed('first word fix in a deck', () => void live.submit({ ...fix(last), text: 'Fixed' }, OP));
    timed('second word fix in that deck', () => void live.submit({ ...fix(last), text: 'Fixed again' }, OP));
    timed('the snapshot after a fix', () => live.snapshot(true));
    timed(
      'hide a slide of another deck',
      () =>
        void live.submit({ k: 'item.hideSlides', itemId: other.itemId, hiddenSlides: [other.slideId!] }, OP),
    );
    timed(
      'skip an item',
      () => void live.submit({ k: 'item.skip', itemId: other.itemId, skipped: true }, OP),
    );
    timed('GO', () => void live.submit({ k: 'go', cueIndex: 0, at: Date.now() + 33 }, OP));
    timed('End service', () => void live.submit({ k: 'endService', at: Date.now() }, OP));
  } finally {
    live.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}
for (const [name, ms] of Object.entries(uses)) {
  ms.sort((a, b) => a - b);
  console.log(`  ${name}: median ${ms[ms.length >> 1]!.toFixed(1)} ms, worst ${ms.at(-1)!.toFixed(1)} ms`);
}
holds.sort((a, b) => a - b);
const med = holds[holds.length >> 1]!;
console.log(
  `bench:live ${MIB} MiB, cues in worker ${CUES ? 'on' : 'off'}: take-over loop hold median ${med.toFixed(1)} ms, worst ${holds.at(-1)!.toFixed(1)} ms over ${RUNS} runs (gate ${TAKEOVER_GATE_MS} ms); hello storm p99: not run`,
);
if (CHECK && med > TAKEOVER_GATE_MS) process.exit(1);
process.exit(0);
