/// <reference lib="webworker" />
/**
 * The import worker (design/27 §2 "Where the deck is parsed", design/15 "Import"): a PowerPoint the operator
 * imports as editable slides is parsed here, never on the page's thread, with the library's faces for the
 * families a deck with a table names (fetched from the hub, read as the hub reads them). One parse per worker:
 * the page terminates it when the parse ends or its deadline passes (`services/pptxParse.ts`). The scene goes
 * back as JSON bytes (transferred), so the page never serializes it.
 */
import { loadDeckFaces, type FaceFile } from '@ordo/importers/pptx-faces.ts';
import { type ClipTry, clipUses } from '@ordo/importers/pptx-clips.ts';
import { parsePptxScene, PPTX_CLIENT_LIMITS, type PptxSceneParse } from '@ordo/importers/pptx-client.ts';
import { sha256Hex } from '@ordo/importers/sha256.ts';
import { clipTryClient } from './clipTryClient.ts';
import { fontDecodeClient } from './fontDecodeClient.ts';

export type ImportIn = {
  t: 'parse';
  file: Blob;
  extendBackgrounds: boolean;
  libreoffice: boolean;
  /** Q24.b: keep heavy slides whole (`PptxClientOptions.wholeSlides`); absent: no. */
  wholeSlides?: boolean;
  /** B2: with `wholeSlides`, the anchors lifted (`PptxClientOptions.moving`); absent: no. */
  moving?: boolean;
  /** The library's faces (`Font` rows) with the URLs their files are fetched from. */
  faces: FaceFile[];
  /**
   * C4 (ORDO_BROWSER_FONTS): decode the deck's embedded faces in a font decode worker (`fontDecodeClient.ts`), measure
   * with them and name them in the scene; absent: no (the parse of 0.14.0).
   */
  embeddedFonts?: true;
  /**
   * No hub makes the clips ready (the demo, a computer without its hub): each is tried here (`clipTry.ts`). `convert`: no
   * service runs, so what needs it is converted too.
   */
  clips?: { convert: boolean };
};
/** One file by itself: a video or sound somebody adds. */
export type ClipIn = { t: 'clip'; file: Blob; kind: 'video' | 'audio'; convert: boolean };
export type ClipOut = { t: 'clip'; clip: { try: ClipTry; file?: Blob } };
/** One clip as this browser found it, by `clipKey`; `file`: what was made of it. */
export type TriedClip = { key: string; try: ClipTry; file?: Blob };
export type ImportOut =
  | { t: 'progress'; pct: number }
  | {
      t: 'done';
      scene: ArrayBuffer;
      ms: number;
      slides: number;
      clips?: TriedClip[];
      /** With `clips`: the deck's own fonts, by the hash the scene names each with. */
      fonts?: [hash: string, file: Blob][];
    }
  | { t: 'error'; message: string };

const post = (m: ImportOut | ClipOut, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

/** A face file fetched from the hub, or undefined when it cannot be (the face is then missing). */
async function fetchFace(url: string): Promise<Uint8Array | undefined> {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) return undefined;
  return new Uint8Array(await r.arrayBuffer());
}

/** Every clip the slides use, tried one after the other. */
async function tried(parse: PptxSceneParse, o: { convert: boolean }): Promise<TriedClip[]> {
  const uses = [...clipUses(parse.scene.slides)].slice(0, PPTX_CLIENT_LIMITS.clips);
  if (!uses.length) return [];
  const clips = clipTryClient();
  const out: TriedClip[] = [];
  for (const [i, [key, c]] of uses.entries()) {
    const zip = parse.zip;
    if (!zip.has(c.part!)) continue;
    const blob = await zip.blob(c.part!, PPTX_CLIENT_LIMITS.spillBytes);
    out.push({
      key,
      ...(await clips.tryClip(blob, {
        kind: c.kind,
        convert: o.convert,
        ...(c.trim ? { trim: c.trim } : {}),
      })),
    });
    post({ t: 'progress', pct: 0.6 + (0.4 * (i + 1)) / uses.length });
  }
  clips.close();
  return out;
}

self.onmessage = async (ev: MessageEvent<ImportIn | ClipIn>) => {
  const m = ev.data;
  if (m?.t === 'clip') {
    const { kind, convert } = m;
    post({ t: 'clip', clip: await clipTryClient().tryClip(m.file, { kind, convert }) });
    return;
  }
  if (!m || m.t !== 'parse') return;
  // C4: the decode worker's client; it starts the worker only for a deck that lists embedded faces.
  const fonts = m.embeddedFonts === true ? fontDecodeClient() : undefined;
  try {
    const own = new Map<string, Blob>();
    // Nobody else reads the deck's fonts where nobody else makes its clips ready.
    const decode =
      fonts && m.clips
        ? async (buf: Uint8Array, part: string) => {
            const out = await fonts.decode(buf, part);
            if ('ttf' in out) own.set(sha256Hex(out.ttf), new Blob([out.ttf as Uint8Array<ArrayBuffer>]));
            return out;
          }
        : fonts?.decode;
    const parse = await parsePptxScene(
      m.file,
      {
        extendBackgrounds: m.extendBackgrounds,
        libreoffice: m.libreoffice,
        ...(m.wholeSlides === true ? { wholeSlides: true } : {}),
        ...(m.wholeSlides === true && m.moving === true ? { moving: true } : {}),
        loadFaces: (parts, deckFaces) => loadDeckFaces(parts, [...(deckFaces ?? []), ...m.faces], fetchFace),
        ...(decode ? { embeddedFonts: { decode } } : {}),
      },
      (pct) => post({ t: 'progress', pct: m.clips ? pct * 0.6 : pct }),
    );
    const clips = m.clips ? await tried(parse, m.clips) : undefined;
    const bytes = new TextEncoder().encode(JSON.stringify(parse.scene));
    const buf = bytes.buffer as ArrayBuffer;
    post(
      {
        t: 'done',
        scene: buf,
        ms: Math.round(parse.ms),
        slides: parse.scene.listed.length,
        ...(clips ? { clips, fonts: [...own] } : {}),
      },
      [buf],
    );
  } catch (e) {
    post({ t: 'error', message: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
  } finally {
    fonts?.close();
  }
};
