/**
 * A deck's embedded faces decoded in the browser's parse (C4, track B; ORDO_BROWSER_FONTS): the faces the hub decodes
 * at import (`apps/hub/src/pptx/embeddedFonts.ts`), decoded here with the same decoder (`fonts/eot.ts`, in the
 * operator's font decode worker: `decode` is injected) under the same rules, so the browser measures its tables with
 * them and names them in its scene (`PptxClientScene.embeddedFaces`). The hub keeps that scene only when the names are
 * exactly its own; the bytes decoded here are never uploaded.
 *
 * The hub's rules: refs from `p:embeddedFontLst` (`readEmbeddedFontRefs`, the hub's pool task), at most
 * `EMBEDDED_FONT_LIMITS.parts`; a part past the hub's spill budget (declared sizes, zip order) is not used ('size');
 * a part over `EOT_LIMITS.inBytes` is refused 'size' as the decoder refuses it (never read here); a refusal is
 * deterministic, so the hub refuses the same face. A passing failure (the decode rejects: its 20 s timeout, no worker;
 * the decoded total past `decodedBytes`; this step's `budgetMs`) throws `EmbeddedFontsAbandoned`: the hub would keep an
 * earlier face or stop at its bound there, so the lists could differ, and the deck goes to the hub without a scene.
 * One decode at a time: peak memory is one part and its face (a face no table needs keeps only its hash).
 */
import { SLOT_FACE, type EmbeddedFontSlot, readEmbeddedFontRefs } from '@ordo/pptx-scene/deck.ts';
import { openPackage } from '@ordo/pptx-scene/opc.ts';
import { EOT_LIMITS, type EotErrorCode, type EotTaskOutput } from './fonts/eot.ts';
import { EMBEDDED_FONT_LIMITS } from './fonts/limits.ts';
import { sha256Hex } from './sha256.ts';
import type { BoundedZip } from './zip-bounded.ts';

/** One font part decoded off this thread (the operator's font decode worker; tests call the decoder). */
export type FaceDecode = (buf: Uint8Array, part: string) => Promise<EotTaskOutput>;

/** A face decoded here: what the scene names (`embeddedFaces`), and its TrueType when a table needs its family. */
export type BrowserFace = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  hash: string;
  bytes: number;
  fsType: number;
  subset: boolean;
  ttf?: Uint8Array;
};

/** A face not used, and why (the hub's reason codes). */
export type RefusedFace = {
  part: string;
  typeface: string;
  slot: EmbeddedFontSlot;
  code: EotErrorCode | 'size';
};

/** The browser gave up on the deck's faces for a passing reason: its scene would be refused, so none is sent. */
export class EmbeddedFontsAbandoned extends Error {
  constructor(why: string) {
    super(`embedded fonts: ${why}`);
    this.name = 'EmbeddedFontsAbandoned';
  }
}

/** Half the operator's parse deadline (`PARSE_DEADLINE_MS`, 90 s). */
export const EMBEDDED_FONTS_BUDGET_MS = 45_000;

export type BrowserFacesOptions = {
  /** The families whose TrueType is kept (those a table of the deck needs); every other face keeps its hash only. */
  keepTtf: (family: string) => boolean;
  signal?: AbortSignal;
  /** The whole step's time (default `EMBEDDED_FONTS_BUDGET_MS`). */
  budgetMs?: number;
  /** Tests: a smaller decoded bound, a clock. */
  decodedBytes?: number;
  now?: () => number;
};

export type BrowserFaces = { faces: BrowserFace[]; refused: RefusedFace[] };

/** The deck's embedded faces decoded (see the module comment). `parts`: the deck's XML with every other part a placeholder. */
export async function browserEmbeddedFaces(
  zip: BoundedZip,
  parts: ReadonlyMap<string, Uint8Array>,
  decode: FaceDecode,
  o: BrowserFacesOptions,
): Promise<BrowserFaces> {
  const now = o.now ?? (() => performance.now());
  const t0 = now();
  const budget = o.budgetMs ?? EMBEDDED_FONTS_BUDGET_MS;
  const bound = o.decodedBytes ?? EMBEDDED_FONT_LIMITS.decodedBytes;
  const stopped = () => {
    if (o.signal?.aborted) throw new Error('the PowerPoint parse was stopped');
  };
  stopped();
  const refs = readEmbeddedFontRefs(openPackage(parts as Map<string, Uint8Array>)).slice(
    0,
    EMBEDDED_FONT_LIMITS.parts,
  );
  const faces: BrowserFace[] = [];
  const refused: RefusedFace[] = [];
  if (!refs.length) return { faces, refused };
  // The parts the hub spills: every ref's part in the zip's order while their declared sizes fit its budget.
  const want = new Set(refs.map((r) => r.part));
  const spilled = new Set<string>();
  let spill = 0;
  for (const e of zip.entries.values()) {
    if (!want.has(e.path)) continue;
    if (spill + e.uncompressedSize > EMBEDDED_FONT_LIMITS.spillBytes) continue;
    spill += e.uncompressedSize;
    spilled.add(e.path);
  }
  let decoded = 0;
  for (const r of refs) {
    stopped();
    if (now() - t0 > budget) throw new EmbeddedFontsAbandoned('the time budget ran out');
    const not = (code: RefusedFace['code']) =>
      refused.push({ part: r.part, typeface: r.typeface, slot: r.slot, code });
    if (!spilled.has(r.part)) {
      not('size');
      continue;
    }
    if (decoded >= bound) throw new EmbeddedFontsAbandoned("the import's decoded fonts are at their limit");
    if (zip.declared(r.part) > EOT_LIMITS.inBytes) {
      not('size');
      continue;
    }
    let buf: Uint8Array;
    try {
      buf = await zip.read(r.part, EOT_LIMITS.inBytes);
    } catch (e) {
      throw new EmbeddedFontsAbandoned(
        `a font part could not be read (${e instanceof Error ? e.message.slice(0, 100) : 'error'})`,
      );
    }
    let out: EotTaskOutput;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const left = Math.max(0, budget - (now() - t0));
      out = await Promise.race([
        decode(buf, r.part),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new EmbeddedFontsAbandoned('the time budget ran out')), left);
        }),
      ]);
    } catch (e) {
      if (e instanceof EmbeddedFontsAbandoned) throw e;
      throw new EmbeddedFontsAbandoned(e instanceof Error ? e.message.slice(0, 100) : 'the decode failed');
    } finally {
      clearTimeout(timer);
    }
    stopped();
    if ('refused' in out) {
      not(out.refused);
      continue;
    }
    if (decoded + out.ttf.length > bound)
      throw new EmbeddedFontsAbandoned("the import's decoded fonts are at their limit");
    decoded += out.ttf.length;
    const face = SLOT_FACE[r.slot];
    faces.push({
      family: r.typeface,
      weight: face.weight,
      style: face.style,
      hash: sha256Hex(out.ttf),
      bytes: out.ttf.length,
      fsType: out.fsType,
      subset: out.subset,
      ...(o.keepTtf(r.typeface) ? { ttf: out.ttf } : {}),
    });
  }
  return { faces, refused };
}
