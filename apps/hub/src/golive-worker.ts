/**
 * Going live prepared beside the running service (design/29 §2.3 M8): the check of a goLive runs in a worker
 * thread of the live process, never on the loop that applies GO, Next and Clear.
 *
 * The worker gets the bundle's JSON bytes as the library sent them (a SharedArrayBuffer view, so nothing is
 * copied on the loop), parses them, checks and quarantines every presentation (`quarantinePresentation`,
 * through `resolvePlaylist`), resolves, serialises the resolved copy once and hashes that buffer: the
 * SHA-256 is the copy's `resolvedId` (M2, live-by-ref). It sends back the buffer (transferred); the live
 * loop then parses it once and applies the goLive.
 *
 * Built as its own bundle entry (dist/golive-worker.js); run from source under tsx in dev and tests. The
 * same module holds the loop's side (`GoLiveWorker`); the worker body runs only in a thread started with
 * GOLIVE_WORKER_TAG.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import {
  type FileRef,
  type Font,
  type GeneralSettings,
  type GoLiveInputs,
  GoLiveRejection,
  type Look,
  type Media,
  type PrerenderRow,
  expandCues,
  resolvePlaylist,
} from '@ordo/domain';
import { type DeckSpan, partedCues, spannedCopy } from './copybytes.ts';
import { playlistPresentationIds, type WhyLeftOut, withoutDecks } from './liveview.ts';
import { type Named, namedIn } from './services.ts';
import { letWorkerLimitsHold } from './worker-heap.ts';

/** What the library process sends for one goLive (`GET /internal/golive/<id>`), plus when it was taken. */
export type GoLiveBundle = {
  playlist: unknown;
  presentations: Record<string, unknown>;
  media: Record<string, Media>;
  /** The geometry files the presentations' shapes name (`ShapeGeom.ref`); absent in a copy saved before them. */
  files?: Record<string, FileRef>;
  /**
   * Pre-rendered slides (design/29 §1.7), all absent when nothing is in them (and in a copy saved before them):
   * each head's pages, and per presentation the keys of its current revision and its picture rows.
   */
  slideHeads?: Record<string, { pages: string[] }>;
  prerenders?: Record<string, PrerenderRow[]>;
  prerenderKeys?: Record<string, string[]>;
  fonts: Font[];
  looks: Look[];
  general: GeneralSettings;
  themes?: import('@ordo/domain').Theme[];
  midiPresets?: import('@ordo/domain').MidiPreset[];
  /** Rows of the playlist taken out of it, their decks not shared with Booth or gone (`servicePlaylist`). */
  leftOut?: GoLiveInputs['leftOut'];
  takenAt: number;
};

/** A bundle as goLive inputs (the playlist and presentations still unvalidated). */
export function bundleInputs(
  b: Omit<GoLiveBundle, 'takenAt'>,
  extra: { takenAt?: number; cachedCopy?: string } = {},
): GoLiveInputs {
  const obj = <T>(x: unknown): Record<string, T> =>
    x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, T>) : {};
  const presentations = obj<unknown>(b.presentations);
  const media = obj<Media>(b.media);
  const files = obj<FileRef>(b.files);
  const heads = obj<{ pages?: unknown }>(b.slideHeads);
  const rows = obj<PrerenderRow[]>(b.prerenders);
  const keys = obj<string[]>(b.prerenderKeys);
  return {
    playlist: b.playlist,
    ...(Array.isArray(b.leftOut) ? { leftOut: b.leftOut } : {}),
    presentation: (id) => (Object.hasOwn(presentations, id) ? presentations[id] : undefined),
    media: (id) => (Object.hasOwn(media, id) ? media[id] : undefined),
    file: (hash) => (Object.hasOwn(files, hash) ? files[hash] : undefined),
    slideHead: (ref) => {
      const pages = Object.hasOwn(heads, ref) ? heads[ref]?.pages : undefined;
      return Array.isArray(pages) ? { pages: pages as string[] } : undefined;
    },
    prerenders: (id) => (Object.hasOwn(rows, id) && Array.isArray(rows[id]) ? rows[id]! : []),
    prerenderKeys: (id) => (Object.hasOwn(keys, id) && Array.isArray(keys[id]) ? keys[id]! : []),
    fonts: () => (Array.isArray(b.fonts) ? b.fonts : []),
    looks: Array.isArray(b.looks) ? b.looks : [],
    general: b.general && typeof b.general === 'object' ? b.general : {},
    ...(Array.isArray(b.themes) ? { themes: b.themes } : {}),
    ...(Array.isArray(b.midiPresets) ? { midiPresets: b.midiPresets } : {}),
    ...(extra.takenAt !== undefined ? { takenAt: extra.takenAt } : {}),
    ...(extra.cachedCopy ? { cachedCopy: extra.cachedCopy } : {}),
  };
}

/** The manifest digest the hub has always used: SHA-256 of the identity parts, 24 hex characters. */
export function manifestDigest(parts: string[]): string {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest('hex').slice(0, 24);
}

export type PrepareInput = {
  playlistId: string;
  /** The bundle's JSON bytes (without `takenAt`). */
  bundle: Uint8Array;
  takenAt: number;
  /** Set when this is a cached copy: the degraded reason naming its time (`cachedCopyReason`). */
  cachedCopy?: string;
  /**
   * The hub's data folder, given with a cached copy only: a font match removed since the copy was saved has lost its
   * files, and its rows are left out (`withoutGoneMatches`).
   */
  dataDir?: string;
  /** Decks the service goes without though the copy has them: they left Booth, or went, since it was taken. */
  leaveOut?: ReadonlyMap<string, WhyLeftOut>;
  /**
   * The hub's switch for pictures (store-2), given only when the hub knows it: `prerenderOn` is what W33 follows,
   * `pictures: false` lists no picture rows and no key set (a bundle saved while the hub was on may carry them).
   */
  prerenderOn?: boolean;
  pictures?: boolean;
  /** B2 (`movingOn`): false draws slides whose record has a live set live (no rows, no W33). Absent: the constant. */
  moving?: boolean;
  /** d/svc 10a: also serialise and hash the cue list (`cues`). Absent: `CUES_IN_WORKER_ON`. */
  cuesOn?: boolean;
};

/**
 * d/svc item 10a (0.16.0 track RB): the take-over's apply held the live loop 0.25 s at 20 MiB with sockets (design/29
 * r2b.9; the gate is 0.2 s), about 50 ms of it serialising and hashing the cue list on the loop. On: the worker also
 * builds the cue list as the reducer does at the goLive (`expandCues` of the copy parsed from the very bytes the loop
 * parses), serialises it as `cuesJson` does (`JSON.stringify`) and hashes it; the live loop takes those bytes into its
 * cue cache when the cue count matches the reducer's (else it serialises its own). The `live_cues` row is
 * byte-identical either way. Off: the loop serialises and hashes the cue list (0.15.0). A compile-time constant read
 * as an injected default (`PrepareInput.cuesOn`, the live service's `cuesInWorker`) and tested both ways.
 */
export const CUES_IN_WORKER_ON = true;
export type PrepareWarning = { message: string; detail?: Record<string, unknown> };
export type PrepareOutput =
  | {
      ok: true;
      /** The resolved copy, serialised once (UTF-8 JSON). */
      buffer: Uint8Array;
      /** d/svc 10a: the cue list's bytes (`JSON.stringify(expandCues(copy))`), their SHA-256 and the cue count;
       * `ends`: where in them each CUES_PER_TURN cues end, so the loop can read them a part at a time. */
      cues?: { id: string; json: Uint8Array; count: number; ends: number[] };
      /** Where each deck of the copy is in `buffer` (`spannedCopy`). */
      deckSpans: DeckSpan[];
      /** SHA-256 of `buffer` (hex): the copy's identity (design/29 M2). */
      resolvedId: string;
      /** What the service's record keeps (services.ts): the files the copy names and the versions of its decks. */
      named: Named;
      /** The font match files a saved copy names, all there when it was prepared; the hub looks again before it starts. */
      matchFiles?: string[];
      /** The decks the playlist names: the hub asks once more whether Booth has them before it starts. */
      decks: string[];
      /** Time in the worker: parse, check and resolve, serialise and hash (ms). */
      ms: { parse: number; resolve: number; serialise: number };
      warnings: PrepareWarning[];
    }
  | { ok: false; reason: string; warnings: PrepareWarning[] };

const utf8 = new TextDecoder();

/**
 * The fonts of a saved copy without the matches (`Font.standIn`) that lost a file since: an output would ask for it in
 * vain, and draw the family half with the match. The whole family goes; its text is drawn as without a match.
 */
export function withoutGoneMatches(fonts: Font[], there: (path: string) => boolean): Font[] {
  const key = (f: Font) => f.family.trim().toLowerCase();
  const gone = new Set(fonts.filter((f) => f.standIn && !there(f.file.path)).map(key));
  return gone.size ? fonts.filter((f) => !(f.standIn && gone.has(key(f)))) : fonts;
}

/**
 * Parse, check, resolve, serialise once and hash a goLive bundle. Pure (no I/O, but for a saved copy's `dataDir`): the
 * worker runs it, tests and a hub without worker threads call it inline. A GoLiveRejection becomes `{ ok: false }`.
 */
export function prepareGoLive(input: PrepareInput): PrepareOutput {
  const warnings: PrepareWarning[] = [];
  const t0 = performance.now();
  let bundle: Omit<GoLiveBundle, 'takenAt'>;
  try {
    bundle = JSON.parse(utf8.decode(input.bundle)) as Omit<GoLiveBundle, 'takenAt'>;
  } catch {
    return {
      ok: false,
      reason: 'The library sent a damaged copy of this playlist; try Go live again',
      warnings,
    };
  }
  if (!bundle || typeof bundle !== 'object')
    return {
      ok: false,
      reason: 'The library sent a damaged copy of this playlist; try Go live again',
      warnings,
    };
  const t1 = performance.now();
  if (input.dataDir !== undefined && Array.isArray(bundle.fonts)) {
    const dir = input.dataDir;
    const fonts = withoutGoneMatches(bundle.fonts, (path) => existsSync(join(dir, path)));
    if (fonts !== bundle.fonts)
      warnings.push({ message: 'going live without font matches whose files are gone' });
    bundle = { ...bundle, fonts };
  }
  if (input.leaveOut?.size) {
    const { playlist, leftOut } = withoutDecks(bundle.playlist, (id) => input.leaveOut!.get(id));
    const before = Array.isArray(bundle.leftOut) ? bundle.leftOut : [];
    bundle = { ...bundle, playlist, leftOut: [...before, ...leftOut] };
  }
  try {
    const resolved = resolvePlaylist(
      bundleInputs(bundle, { takenAt: input.takenAt, cachedCopy: input.cachedCopy }),
      input.playlistId,
      {
        digest: manifestDigest,
        warn: (message, detail) => warnings.push({ message, detail }),
        ...(input.prerenderOn !== undefined ? { prerenderOn: input.prerenderOn } : {}),
        ...(input.pictures !== undefined ? { pictures: input.pictures } : {}),
        ...(input.moving !== undefined ? { moving: input.moving } : {}),
      },
    );
    const t2 = performance.now();
    const { buffer, deckSpans } = spannedCopy(resolved);
    const resolvedId = createHash('sha256').update(buffer).digest('hex');
    let cues: { id: string; json: Uint8Array; count: number; ends: number[] } | undefined;
    if (input.cuesOn ?? CUES_IN_WORKER_ON) {
      // The reducer builds the cue list from the copy the loop parses: built here from the same bytes.
      const list = expandCues(JSON.parse(utf8.decode(buffer)) as Parameters<typeof expandCues>[0]);
      const { json, ends } = partedCues(list);
      cues = { id: createHash('sha256').update(json).digest('hex'), json, count: list.length, ends };
    }
    const t3 = performance.now();
    const dir = input.dataDir;
    const matchFiles =
      dir === undefined ? [] : resolved.fonts.flatMap((f) => (f.standIn ? [join(dir, f.file.path)] : []));
    return {
      ok: true,
      buffer,
      ...(cues ? { cues } : {}),
      deckSpans,
      resolvedId,
      named: namedIn(resolved, utf8.decode(buffer)),
      ...(matchFiles.length ? { matchFiles } : {}),
      decks: playlistPresentationIds(bundle.playlist),
      ms: { parse: t1 - t0, resolve: t2 - t1, serialise: t3 - t2 },
      warnings,
    };
  } catch (e) {
    if (e instanceof GoLiveRejection) return { ok: false, reason: e.message, warnings };
    throw e;
  }
}

/** The thread's tag: the worker body runs only where workerData carries it. */
export const GOLIVE_WORKER_TAG = 'ordo-golive-worker';
/** A check that takes longer is abandoned (its worker terminated) and the goLive refused. */
export const PREPARE_TIMEOUT_MS = 60_000;
/** An idle worker exits after this; the next prepare starts a new one. */
const IDLE_MS = 60_000;
/**
 * The worker's heap: a bundle up to the fetch bound (`BUNDLE_MAX_BYTES`) parsed, its presentations checked and
 * the resolved copy serialised, with room to spare; small enough to fail in seconds instead of growing the
 * live process towards the container's limit.
 */
export const GOLIVE_WORKER_LIMITS = { maxOldGenerationSizeMb: 1024, maxYoungGenerationSizeMb: 64 };

/** Where the worker entry lives: next to this module, `.ts` from source (tsx) or `.js` in the bundle. */
export function goLiveWorkerUrl(): URL {
  const here = import.meta.url;
  return new URL(here.endsWith('.ts') ? './golive-worker.ts' : './golive-worker.js', here);
}

function tsxLoaderUrl(): string {
  const pkg = createRequire(import.meta.url).resolve('tsx/package.json');
  return pathToFileURL(join(dirname(pkg), 'dist', 'loader.mjs')).href;
}

type Pending = { resolve(o: PrepareOutput): void; reject(e: Error): void; timer: NodeJS.Timeout };

/**
 * The live loop's side: one worker thread, started on first use, `unref`'d, gone after IDLE_MS idle. One
 * check at a time per message id; a check past its timeout terminates the worker (a stuck parse cannot be
 * interrupted otherwise). When no worker can start, the check runs inline (logged by the caller).
 */
export class GoLiveWorker {
  private worker?: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private idle?: NodeJS.Timeout;
  private url: URL;
  /** The worker could not start: checks run inline from then on. */
  inline = false;
  constructor(url: URL = goLiveWorkerUrl()) {
    this.url = url;
  }

  run(input: PrepareInput, timeoutMs = PREPARE_TIMEOUT_MS): Promise<PrepareOutput> {
    if (this.inline) return Promise.resolve().then(() => prepareGoLive(input));
    const w = this.spawn();
    if (!w) return Promise.resolve().then(() => prepareGoLive(input));
    clearTimeout(this.idle);
    const id = this.nextId++;
    return new Promise<PrepareOutput>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(new Error(`checking the service took longer than ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      try {
        // A SharedArrayBuffer view is shared, never copied; any other buffer is cloned.
        w.postMessage({ id, input });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e as Error);
      }
    });
  }

  async close(): Promise<void> {
    clearTimeout(this.idle);
    const w = this.worker;
    this.worker = undefined;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error('cancelled'));
      this.pending.delete(id);
    }
    await w?.terminate().catch(() => undefined);
  }

  private spawn(): Worker | undefined {
    if (this.worker) return this.worker;
    const fromSource = this.url.pathname.endsWith('.ts');
    let w: Worker;
    try {
      letWorkerLimitsHold();
      w = new Worker(this.url, {
        workerData: { ordo: GOLIVE_WORKER_TAG },
        ...(fromSource ? { execArgv: ['--import', tsxLoaderUrl()] } : {}),
        resourceLimits: GOLIVE_WORKER_LIMITS,
      });
    } catch {
      this.inline = true;
      return undefined;
    }
    w.unref();
    w.on('message', (m: { id: number; out?: PrepareOutput; error?: string }) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.out) p.resolve(m.out);
      else p.reject(new Error(m.error ?? 'the check failed'));
      if (!this.pending.size) this.armIdle();
    });
    w.on('error', (e) => this.drop(w, e));
    w.on('exit', (code) => this.drop(w, new Error(`the check's worker exited with code ${code}`)));
    this.worker = w;
    return w;
  }

  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (!this.pending.size) void this.close();
    }, IDLE_MS);
    this.idle.unref();
  }

  private drop(w: Worker, e: Error): void {
    if (this.worker !== w) return;
    this.worker = undefined;
    const oom = (e as { code?: string }).code === 'ERR_WORKER_OUT_OF_MEMORY';
    const err = oom ? new Error('this service needs more memory than going live may use') : e;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
      this.pending.delete(id);
    }
  }

  private fail(e: Error): void {
    const w = this.worker;
    if (w) {
      this.drop(w, e);
      void w.terminate().catch(() => undefined);
    }
  }
}

// ---- the worker thread ----
if (!isMainThread && parentPort && (workerData as { ordo?: string } | null)?.ordo === GOLIVE_WORKER_TAG) {
  const port = parentPort;
  port.on('message', (m: { id: number; input: PrepareInput }) => {
    try {
      const out = prepareGoLive(m.input);
      port.postMessage(
        { id: m.id, out },
        out.ok
          ? [out.buffer.buffer as ArrayBuffer, ...(out.cues ? [out.cues.json.buffer as ArrayBuffer] : [])]
          : [],
      );
    } catch (e) {
      port.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) });
    }
  });
}
