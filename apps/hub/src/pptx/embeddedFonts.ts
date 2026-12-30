/**
 * A deck's embedded fonts at import (B3 embedded fonts; design/27 §10 M8): the faces `p:embeddedFontLst` lists are
 * read from the stored deck, decoded on the CPU pool (task `eot`, `fonts/eot.ts`: EOT, MTX, ODTTF, plain sfnt; never
 * on the event loop), stored content-addressed (two decks embedding one face share its file) and written as font rows
 * scoped to the presentation (`Font.scope`, `Font.embed`): only that presentation's objects use them. Decoding happens
 * here only, never at goLive: outputs fetch the stored files before GO like any library face.
 *
 * Bounds of an untrusted deck: at most `PPTX_LIMITS.fonts` parts, each at most `EOT_LIMITS.inBytes` read, at most
 * `EMBEDDED_FONT_LIMITS.decodedBytes` decoded per import (a hard bound: faces past it are skipped and logged), two
 * decodes at once. A face that fails is skipped with its reason; a failure never fails the import. A face that fails
 * for a passing reason (the pool timed out, had no worker or failed the task, or the import's decoded bound was reached
 * first) keeps the row an earlier import stored for it: Re-import, Reset slide and Make shapes editable rebuild on a
 * busy hub without stripping the deck's faces. A face the decoder refuses, or no longer in the deck, is dropped.
 */
import { readFile } from 'node:fs/promises';
import type { Font } from '@ordo/domain';
import { EMBEDDED_FONT_LIMITS } from '@ordo/importers/fonts/limits.ts';
import { extractZip } from '@ordo/importers/zip-stream.ts';
import { type EmbeddedFontRef, SLOT_FACE } from '@ordo/pptx-scene/deck.ts';
import { errorMessage } from '../errors.ts';
import { EOT_LIMITS } from '../fonts/eot.ts';
import type { Library } from '../library.ts';
import { type CpuPool, type CpuTasks, WorkerStartError } from '../pool.ts';
import type { Store } from '../store.ts';
import { FONT_PART } from './deckParts.ts';
import { logSafe } from './report.ts';
import { PPTX_LIMITS } from './shared.ts';

/** The import's bounds, shared with the browser's decode (C4, `@ordo/importers/fonts/limits.ts`). */
export { EMBEDDED_FONT_LIMITS };

/** The deck parts that say which faces are embedded: the package and presentation relationships, the presentation. */
const STRUCTURE =
  /^(\[Content_Types\]\.xml|_rels\/\.rels|ppt\/presentation\.xml|ppt\/_rels\/presentation\.xml\.rels)$/i;

export type EmbeddedFontsArgs = {
  deck: string;
  scratch: string;
  presentationId: string;
  lib: Library;
  store: Store;
  pool: Pick<CpuPool, 'run'>;
  signal: AbortSignal;
  log: (level: 'info' | 'warn', line: string) => void;
  /** Tests: a smaller decoded bound. */
  decodedBytes?: number;
  /** Whether the presentation is frozen in the live session (ADR 0007): its faces are then left as they are. */
  locked?: (presentationId: string) => boolean;
};

/** The embedded faces the deck lists (pool task `pptx-font-refs` over the structure parts). */
async function refsOf(a: EmbeddedFontsArgs): Promise<EmbeddedFontRef[]> {
  const fontParts = new Set<string>();
  const zip = await extractZip(a.deck, {
    dir: a.scratch,
    nested: false,
    distinct: true,
    spill: () => false,
    skip: (path) => {
      // Font parts are only named here (a slot must name a part that exists); their bytes are read later.
      if (FONT_PART.test(path)) {
        fontParts.add(path);
        return true;
      }
      return !STRUCTURE.test(path);
    },
    maxEntryBytes: PPTX_LIMITS.xmlPartBytes,
    maxInMemoryBytes: 4 * PPTX_LIMITS.xmlPartBytes,
    signal: a.signal,
  });
  // A deck without font parts embeds nothing: no pool call (the common case).
  if (!fontParts.size) return [];
  const parts = new Map<string, Uint8Array>(zip.files);
  for (const k of fontParts) parts.set(k, new Uint8Array(0));
  return a.pool.run('pptx-font-refs', { parts }, { signal: a.signal });
}

/**
 * The faces an import decoded, not written yet (`stageEmbeddedFonts`): what its slides are measured with, and what it
 * writes as the presentation's scoped faces only if its work is kept.
 */
export type StagedFaces = {
  /**
   * The faces the import measures with: those this run decoded (ids `staged:<n>`, files stored, no row yet), and the
   * rows an earlier import stored that a passing failure of this run keeps.
   */
  readonly faces: Font[];
  /**
   * Write the decoded faces as the presentation's scoped faces and drop its other scoped faces (as a re-import of the
   * deck), and say so in the log: the presentation's scoped faces after it. A presentation in the live session keeps
   * its faces as they are (nothing written or dropped). The rows are written before the first await.
   */
  commit(): Promise<Font[]>;
  /** The work is not kept (a re-import not saved): no row changes; the files this run stored and no row names go. */
  discard(): Promise<void>;
};

/**
 * Import the deck's embedded faces for `presentationId`: the presentation's scoped faces after the import (the rows
 * written, and those an earlier import stored for a face this run could not decode for a passing reason); its other
 * earlier scoped faces are dropped, as a re-import of the deck. `stageEmbeddedFonts` then `commit`.
 */
export async function importEmbeddedFonts(a: EmbeddedFontsArgs): Promise<Font[]> {
  return (await stageEmbeddedFonts(a)).commit();
}

/**
 * Decode the deck's embedded faces for `presentationId` without writing a row (B3 deepen: a re-import, a Reset slide
 * or a Make shapes editable that is then not saved must leave the deck's faces as they were). The files are stored
 * (content-addressed); the caller commits the faces with its save or discards them.
 */
export async function stageEmbeddedFonts(a: EmbeddedFontsArgs): Promise<StagedFaces> {
  const unchanged = (faces: Font[]): StagedFaces => ({
    faces,
    commit: async () => a.lib.fonts.scopedFonts(a.presentationId),
    discard: async () => {},
  });
  // A live presentation's faces are on the outputs' manifest: nothing replaces or drops them during the service.
  if (a.locked?.(a.presentationId)) {
    a.log('info', 'embedded faces left as they are: the presentation is in the live session');
    return unchanged(a.lib.fonts.scopedFonts(a.presentationId));
  }
  let refs: EmbeddedFontRef[];
  try {
    refs = await refsOf(a);
  } catch (e) {
    if (a.signal.aborted) throw e;
    a.log('warn', `embedded fonts not read: ${logSafe(errorMessage(e), 200)}`);
    return { ...unchanged([]), commit: async () => [] };
  }
  if (!refs.length) return commitLater(a, [], [], () => undefined);
  if (refs.length > PPTX_LIMITS.fonts) {
    a.log(
      'warn',
      `${refs.length - PPTX_LIMITS.fonts} embedded face(s) past the ${PPTX_LIMITS.fonts} an import reads: not used`,
    );
    refs = refs.slice(0, PPTX_LIMITS.fonts);
  }
  const want = new Set(refs.map((r) => r.part));
  const spilled = await extractZip(a.deck, {
    dir: a.scratch,
    nested: false,
    distinct: true,
    spill: () => true,
    skip: (path) => !want.has(path),
    maxEntryBytes: EOT_LIMITS.inBytes,
    maxSpillBytes: Math.min(PPTX_LIMITS.spillBytes, PPTX_LIMITS.fonts * EOT_LIMITS.inBytes),
    signal: a.signal,
  });
  const bound = a.decodedBytes ?? EMBEDDED_FONT_LIMITS.decodedBytes;
  let decoded = 0;
  const staged: Font[] = [];
  // Why faces were not used this run, by reason code (the summary line when none is).
  const reasons = new Map<string, number>();
  const notUsed = (r: EmbeddedFontRef, why: string) => {
    const code = why.replace(/ \(.*$/, '');
    reasons.set(code, (reasons.get(code) ?? 0) + 1);
    a.log('info', `embedded face ${logSafe(r.typeface, 100)} (${r.slot}) not used: ${why}`);
  };
  // The rows an earlier import stored, and those of them a passing failure of this run keeps.
  const before = a.lib.fonts.scopedFonts(a.presentationId);
  const kept: Font[] = [];
  const keepEarlier = (r: EmbeddedFontRef) => {
    const face = SLOT_FACE[r.slot];
    for (const f of before)
      if (
        f.family === r.typeface &&
        f.weight === face.weight &&
        f.style === face.style &&
        !f.unicodeRange &&
        !kept.includes(f)
      )
        kept.push(f);
  };
  /** Not used this run for a passing reason: the face an earlier run stored stays. */
  const notNow = (r: EmbeddedFontRef, why: string) => {
    notUsed(r, why);
    keepEarlier(r);
  };
  let next = 0;
  let poolDown = false;
  const work = async () => {
    while (next < refs.length) {
      const r = refs[next++]!;
      const file = spilled.onDisk.get(r.part);
      if (!file) {
        notUsed(r, 'size');
        continue;
      }
      if (poolDown) {
        notNow(r, 'no worker');
        continue;
      }
      if (decoded >= bound) {
        notNow(r, "size (the import's decoded fonts are at their limit)");
        continue;
      }
      const buf = new Uint8Array(await readFile(file));
      let out: CpuTasks['eot']['output'];
      try {
        out = await a.pool.run(
          'eot',
          { buf, part: r.part },
          { signal: a.signal, transfer: [buf.buffer as ArrayBuffer] },
        );
      } catch (e) {
        if (a.signal.aborted) throw e;
        if (e instanceof WorkerStartError) poolDown = true;
        notNow(r, /timed out/i.test(errorMessage(e)) ? 'timeout' : logSafe(errorMessage(e), 120));
        continue;
      }
      if ('refused' in out) {
        notUsed(r, out.refused);
        continue;
      }
      if (decoded + out.ttf.length > bound) {
        decoded = bound;
        notNow(r, "size (the import's decoded fonts are at their limit)");
        continue;
      }
      decoded += out.ttf.length;
      const ref = await a.store.putBytes(out.ttf, { ext: 'ttf', mime: 'font/ttf', dir: 'fonts' });
      staged.push({
        id: `staged:${staged.length}`,
        family: r.typeface,
        ...SLOT_FACE[r.slot],
        file: ref,
        source: 'upload',
        scope: a.presentationId,
        embed: { fsType: out.fsType, subset: out.subset },
      });
    }
  };
  // The job's log marks where the decodes start ('embedded fonts read in' marks their end, `importFaces.ts`).
  a.log('info', `decoding ${refs.length} embedded face(s)`);
  try {
    await Promise.all(Array.from({ length: EMBEDDED_FONT_LIMITS.concurrent }, work));
  } catch (e) {
    await releaseUnnamed(a, staged);
    throw e;
  }
  const still = kept.filter((f) => !staged.some((s) => sameFace(s, f)));
  const why = [...reasons].map(([code, n]) => (n > 1 ? `${code} ×${n}` : code)).join(', ');
  return commitLater(a, staged, still, (n) => {
    // Every face failed: said plainly, with the reasons, in the import report (a warning).
    if (!n && !still.length)
      return {
        level: 'warn',
        line: `the deck's ${refs.length} embedded face(s) could not be used (${logSafe(why, 160)}): its text is drawn with the library's faces`,
      };
    const notUsedCount = [...reasons.values()].reduce((x, y) => x + y, 0);
    return {
      level: 'info',
      line:
        `${n} embedded face(s) used` +
        (still.length ? `, ${still.length} kept from an earlier import` : '') +
        (notUsedCount ? `, ${notUsedCount} not used (${logSafe(why, 120)})` : ''),
    };
  });
}

const sameFace = (a: Font, b: Font) =>
  a.family === b.family && a.weight === b.weight && a.style === b.style && !b.unicodeRange;

/** The files of `faces` that no row names any more, released (a staged face that was never written). */
async function releaseUnnamed(a: { store: Store }, faces: readonly Font[]): Promise<void> {
  for (const h of new Set(faces.map((f) => f.file.hash))) await a.store.release(h);
}

function commitLater(
  a: EmbeddedFontsArgs,
  staged: Font[],
  still: Font[],
  line: (written: number) => { level: 'info' | 'warn'; line: string } | undefined,
): StagedFaces {
  let settled = false;
  return {
    faces: [...staged, ...still],
    async commit() {
      if (settled) return a.lib.fonts.scopedFonts(a.presentationId);
      settled = true;
      if (a.locked?.(a.presentationId)) {
        a.log('info', 'embedded faces left as they are: the presentation is in the live session');
        await releaseUnnamed(a, staged);
        return a.lib.fonts.scopedFonts(a.presentationId);
      }
      const written: Font[] = [];
      for (const { id: _id, ...face } of staged) {
        const font = a.lib.fonts.upsertFont(face);
        a.lib.emit([{ kind: 'font', id: font.id, entity: font }]);
        written.push(font);
      }
      const keep = new Set([...written, ...still].map((f) => f.id));
      const stillThere = still.filter((f) => a.lib.fonts.getFont(f.id));
      await dropScopedFaces(a, a.presentationId, keep);
      const said = line(written.length);
      if (said) a.log(said.level, said.line);
      return [...written, ...stillThere];
    },
    async discard() {
      if (settled) return;
      settled = true;
      await releaseUnnamed(a, staged);
    },
  };
}

/**
 * Delete a presentation's scoped faces not in `keep` and release their files when nothing else names them (a file a
 * library upload or another deck shares stays). The rows are the presentation's, whatever ORDO_EMBEDDED_FONTS says.
 */
export async function dropScopedFaces(
  deps: { lib: Library; store: Store },
  presentationId: string,
  keep: ReadonlySet<string>,
): Promise<number> {
  const gone = deps.lib.fonts.scopedFonts(presentationId).filter((f) => !keep.has(f.id));
  if (!gone.length) return 0;
  for (const f of gone) deps.lib.fonts.deleteFont(f.id);
  deps.lib.emit(gone.map((f) => ({ kind: 'font' as const, id: f.id, deleted: true })));
  for (const h of new Set(gone.map((f) => f.file.hash))) await deps.store.release(h);
  return gone.length;
}
