/**
 * The operator's side of the browser parse (design/27 §2 "Where the deck is parsed", design/15 "Import"): a
 * PowerPoint imported as editable slides is parsed in the import worker (`workers/import.worker.ts`), so the
 * hub only checks and stores it. The service never pays for an import:
 *
 * - **Not while live**: while this browser runs a service or a show, the deck is uploaded without a scene and the hub
 *   parses it at a low priority; no browser CPU is spent next to GO.
 * - **In a worker with a deadline**: one worker per parse, terminated when it answers or when
 *   `PARSE_DEADLINE_MS` passes, so a large or crafted deck can neither freeze nor crash the page.
 * - **Any failure falls back**: a timeout, an error, a browser without what the parse needs, a table in a
 *   face only the hub can measure: the deck is uploaded without a scene and the hub parses it. Every
 *   fallback is counted (`useImportParse`, shown in Settings, Diagnostics, and in the operator log export)
 *   and written to the operator log.
 */
import { type Font, realFonts, scaleField, visibleFonts } from '@ordo/domain';
import { fileUrl } from '@ordo/client';
import { create } from 'zustand';
import type { ImportIn, ImportOut, TriedClip } from '../workers/import.worker.ts';
import { log } from './log.ts';

/** How long the import worker may parse one deck before it is terminated and the hub parses it. */
export const PARSE_DEADLINE_MS = 90_000;
const CLIPS_DEADLINE_MS = 30 * 60_000;

/**
 * The largest scene the hub takes (`apps/hub/src/pptx/clientScene.ts` `CLIENT_SCENE_LIMITS`): a larger one is
 * not uploaded at all, since the hub would drop it and parse the deck itself.
 */
export const SCENE_MAX_BYTES = 32 * 1024 * 1024;

/** Why a deck went to the hub without a scene. */
export type HubReason = 'live' | 'timeout' | 'failed' | 'unavailable';

/** What this browser's parses came to since the page loaded. */
export type ImportParseStats = {
  /** Decks parsed here and uploaded with their scene. */
  parsed: number;
  /** Decks left to the hub, by reason. */
  hub: Record<HubReason, number>;
  /** The latest parse: when, how, and how long it took or why it went to the hub. */
  last?: { at: number; outcome: 'parsed' | HubReason; ms?: number; detail?: string };
};

const EMPTY: ImportParseStats = { parsed: 0, hub: { live: 0, timeout: 0, failed: 0, unavailable: 0 } };

export const useImportParse = create<ImportParseStats>(() => structuredClone(EMPTY));

/** Forget the counts (tests). */
export function resetImportParse(): void {
  useImportParse.setState(structuredClone(EMPTY), true);
}

function record(outcome: 'parsed' | HubReason, name: string, ms?: number, detail?: string): void {
  useImportParse.setState((s) => ({
    parsed: s.parsed + (outcome === 'parsed' ? 1 : 0),
    hub: outcome === 'parsed' ? s.hub : { ...s.hub, [outcome]: s.hub[outcome] + 1 },
    last: { at: Date.now(), outcome, ...(ms !== undefined ? { ms } : {}), ...(detail ? { detail } : {}) },
  }));
  const file = name.slice(0, 120);
  if (outcome === 'parsed') log('info', `PowerPoint ${file}: parsed in this browser in ${ms ?? 0} ms`);
  else
    log(
      'warn',
      `PowerPoint ${file}: the hub parses it (${HUB_REASON_TEXT[outcome]}${detail ? `: ${detail.slice(0, 200)}` : ''})`,
    );
}

/** Each reason in the volunteer's words (the Diagnostics page, the operator log). */
export const HUB_REASON_TEXT: Record<HubReason, string> = {
  live: 'a playlist was live',
  timeout: 'the browser took too long',
  failed: 'the browser could not read it',
  unavailable: 'this browser cannot parse in the background',
};

/**
 * The library's faces as the worker fetches them (`FaceFile`). C4 (`dropScoped`, with ORDO_BROWSER_FONTS): the faces
 * other decks embedded (scoped rows) are left out, as the hub measures with `libraryFonts()` only; the deck's own
 * faces are decoded in the worker. Without it every row is passed, as in 0.14.0. The font matches that draw come after
 * the real faces, as the hub lists them (importSlides.ts), so both measure a table with the face the screens use.
 */
export function faceFiles(fonts: readonly Font[], o: { dropScoped?: boolean } = {}): ImportIn['faces'] {
  const rows = visibleFonts(o.dropScoped ? fonts.filter((f) => !f.scope) : fonts);
  return [...realFonts(rows), ...rows.filter((f) => f.standIn)].map((f) => ({
    family: f.family,
    weight: f.weight,
    italic: f.style === 'italic',
    url: fileUrl(f.file.hash),
    ...(f.standIn && f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
    ...scaleField(f),
  }));
}

export type ParseRequest = {
  file: Blob;
  name: string;
  extendBackgrounds: boolean;
  libreoffice: boolean;
  /** Q24.b: keep heavy slides whole (`keepsSlidesWhole`); absent: no. */
  wholeSlides?: boolean;
  /** B2: with `wholeSlides`, moving heavy slides kept whole too (`liftsAnchors`); absent: no. */
  moving?: boolean;
  fonts: readonly Font[];
  /**
   * C4: decode the deck's embedded faces in the browser and name them in the scene (`decodesFontsHere`: the hub's
   * ORDO_BROWSER_FONTS under ORDO_EMBEDDED_FONTS); absent: no.
   */
  embeddedFonts?: boolean;
  /** A playlist is live: the deck goes to the hub without a parse here. */
  live: boolean;
  onProgress?: (pct: number) => void;
  /** Try the clips here too (`ImportIn.clips`); the parse then has no deadline of its own. */
  clips?: { convert: boolean };
};
/** What a parse gives: the scene for the upload, and without a hub the clips that were tried and the deck's own fonts. */
export type Parsed = { scene: Blob; clips?: TriedClip[]; fonts?: [hash: string, file: Blob][] };

/** What starts an import worker (tests give a fake one). */
export type WorkerFactory = () => Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

const defaultWorker: WorkerFactory = () =>
  new Worker(new URL('../workers/import.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ordo-import',
  });

/**
 * The scene of a deck parsed in the import worker, as the `clientScene` part of the upload; undefined when
 * the hub is to parse it (see the module comment). Never throws.
 */
export async function clientScene(
  r: ParseRequest,
  env: { worker?: WorkerFactory; deadlineMs?: number } = {},
): Promise<Parsed | undefined> {
  if (r.live) {
    record('live', r.name);
    return undefined;
  }
  let w: ReturnType<WorkerFactory>;
  try {
    if (typeof Worker === 'undefined' && !env.worker) throw new Error('no Web Worker');
    w = (env.worker ?? defaultWorker)();
  } catch (e) {
    record('unavailable', r.name, undefined, e instanceof Error ? e.message : String(e));
    return undefined;
  }
  const t0 = performance.now();
  // Clips take as long as they are, and no hub is there to do it instead.
  const deadline = env.deadlineMs ?? (r.clips ? CLIPS_DEADLINE_MS : PARSE_DEADLINE_MS);
  return new Promise<Parsed | undefined>((resolve) => {
    let settled = false;
    const finish = (blob: Parsed | undefined, outcome: 'parsed' | HubReason, detail?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // One parse per worker: whatever it holds (the deck's XML, the faces) is freed with it.
      try {
        w.terminate();
      } catch {
        /* already gone */
      }
      record(outcome, r.name, Math.round(performance.now() - t0), detail);
      resolve(blob);
    };
    const timer = setTimeout(
      () => finish(undefined, 'timeout', `after ${Math.round(deadline / 1000)} s`),
      deadline,
    );
    w.onmessage = (ev: MessageEvent<ImportOut>) => {
      const m = ev.data;
      if (!m || typeof m !== 'object') return;
      if (m.t === 'progress') r.onProgress?.(Math.max(0, Math.min(1, m.pct)));
      else if (m.t === 'done')
        if (m.scene.byteLength > SCENE_MAX_BYTES)
          finish(undefined, 'failed', 'its scene is larger than the hub takes');
        else
          finish(
            {
              scene: new Blob([m.scene], { type: 'application/json' }),
              ...(m.clips ? { clips: m.clips } : {}),
              ...(m.fonts ? { fonts: m.fonts } : {}),
            },
            'parsed',
          );
      else if (m.t === 'error') finish(undefined, 'failed', m.message);
    };
    w.onerror = (e: ErrorEvent) => {
      e.preventDefault?.();
      finish(undefined, 'failed', e.message || 'the import worker stopped');
    };
    const msg: ImportIn = {
      t: 'parse',
      file: r.file,
      extendBackgrounds: r.extendBackgrounds,
      libreoffice: r.libreoffice,
      wholeSlides: r.wholeSlides === true,
      ...(r.wholeSlides === true && r.moving === true ? { moving: true } : {}),
      faces: faceFiles(r.fonts, { dropScoped: r.embeddedFonts === true }),
      ...(r.embeddedFonts === true ? { embeddedFonts: true as const } : {}),
      ...(r.clips ? { clips: r.clips } : {}),
    };
    try {
      w.postMessage(msg);
    } catch (e) {
      finish(undefined, 'unavailable', e instanceof Error ? e.message : String(e));
    }
  });
}
