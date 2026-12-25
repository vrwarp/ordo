/**
 * B5 Part A, "Make shapes editable" (Q62, Q91): the `pptx-reimport` job of a request with `unpicture`
 * (`PptxReimportPayload.unpicture`, `reimport.ts` `reimportJob` hands it here once the lock, the LibreOffice follow-up
 * and the stored deck are checked). It converts the picture's one deck slide on the pool in put-back mode
 * (`NativeJobEnv.putBack`: the picture plan runs, the matching run is written as its shapes, nothing is drawn, no browser
 * is started), splices those objects into the stored slide in the picture's place (`unpicture.ts` `spliceUnpicture`,
 * every other object and edit kept) and saves one revision by `REIMPORT_BY`. It never uses `planReimport`'s edited
 * check: the point is to keep the edits. With `RASTER_EDIT_ON` false (`env.rasterEdit`, injected by tests) it does
 * nothing and answers 'gone'. Nothing is written while the presentation is live-locked (the job defers itself, before
 * the conversion and again before the save).
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import {
  GEOM_FILE_MAX_BYTES,
  GeomFile,
  parsePathData,
  pathDataPoints,
  type Presentation,
  Presentation as PresentationSchema,
  type PresentationKind,
  RASTER_EDIT_ON,
  slideBytes,
} from '@ordo/domain';
import type { EasyOptions } from '@ordo/domain/prerender.ts';
import { quickBytes } from '@ordo/importers/pptx-ladder.ts';
import type { PptxReimportResult, PptxUnpictured } from '@ordo/protocol';
import { writeTx } from '../db.ts';
import { errorMessage, HttpError, notFound } from '../errors.ts';
import { type JobCtx, JobDeferred } from '../jobs.ts';
import { buildNative, type NativeBuild, type NativeJobEnv } from './nativeJob.ts';
import { logSafe } from './report.ts';
import {
  mediaMotion,
  type PptxDeps,
  type PptxNativePayload,
  type PptxReimportPayload,
  recordOptions,
} from './shared.ts';
import { spliceUnpicture, unpictureTarget } from './unpicture.ts';

/** The env of a put-back job: the native env, and the feature's switch (default `RASTER_EDIT_ON`; tests inject it). */
export type UnpictureEnv = NativeJobEnv & { rasterEdit?: boolean };

/** What the job's caller lends it (`reimport.ts`'s own steps, so both jobs defer and save alike). */
export type UnpictureSteps = {
  deferWhileLocked: (ctx: JobCtx<PptxReimportPayload>) => never;
  deferWhileFollowUp: () => never;
  followUpActive: (presentationId: string) => boolean;
  deckOf: (p: Pick<Presentation, 'source'>) => string | undefined;
  by: string;
  saveTries: number;
};

/**
 * The pre-render record options of a put-back's slide (`planRecord` in `spliceUnpicture`): only where the build kept
 * heavy slides whole, its clips counted as motions, and with the build's own B2 moving answer (`keepsAnchored`, decided
 * once per job by `movingOn`), as a re-import's merge passes it, so a spliced slide gets the live set the hub keys.
 */
export function unpictureRecord(
  kind: PresentationKind | undefined,
  motion: (mediaId: string) => boolean | undefined,
  build: Pick<NativeBuild, 'keepsWhole' | 'keepsAnchored'> & { clipIds: Iterable<string> },
): EasyOptions | undefined {
  return build.keepsWhole
    ? recordOptions(kind, motion, new Set(build.clipIds), build.keepsAnchored === true)
    : undefined;
}

const answer = (presentationId: string, unpictured: PptxUnpictured, rev?: number): PptxReimportResult => ({
  presentationId,
  ...(rev !== undefined ? { rev } : {}),
  regenerated: 0,
  keptEdited: 0,
  replaced: 0,
  userObjects: 0,
  unpictured,
});

/**
 * The stored path points of a geometry file (`ShapeGeom.ref`), read bounded by `GEOM_FILE_MAX_BYTES` (the file's size
 * is taken from the open file, and no more than the bound is ever read); undefined when it is not stored, too large,
 * or not a geometry, as the screens then draw the paths beside the ref (`spliceUnpicture` counts those). Each file is
 * read once per reader.
 */
export function geomPointsReader(deps: Pick<PptxDeps, 'lib' | 'store'>): (ref: string) => number | undefined {
  const seen = new Map<string, number | undefined>();
  return (ref) => {
    if (seen.has(ref)) return seen.get(ref);
    let n: number | undefined;
    try {
      const f = deps.lib.getFile(ref);
      const text = f ? readBounded(deps.store.abs(f.path), GEOM_FILE_MAX_BYTES) : undefined;
      const g = text === undefined ? undefined : GeomFile.safeParse(JSON.parse(text));
      if (g?.success) {
        n = 0;
        for (const p of g.data.paths) n += pathDataPoints(parsePathData(p.d));
      }
    } catch {
      n = undefined;
    }
    seen.set(ref, n);
    return n;
  };
}

/** A file's text when it holds at most `max` bytes, else undefined (never more than `max` + 1 bytes are read). */
function readBounded(abs: string, max: number): string | undefined {
  const fd = openSync(abs, 'r');
  try {
    const size = fstatSync(fd).size;
    if (size > max) return undefined;
    // One byte more than the size said: a file that grew since is caught, not read on.
    const buf = Buffer.alloc(size + 1);
    let got = 0;
    for (let r = 1; r > 0 && got < buf.length; got += r) r = readSync(fd, buf, got, buf.length - got, null);
    return got > size ? undefined : buf.toString('utf8', 0, got);
  } finally {
    closeSync(fd);
  }
}

export async function unpictureJob(
  deps: PptxDeps,
  ctx: JobCtx<PptxReimportPayload>,
  env: UnpictureEnv,
  p0: Presentation,
  lo: boolean,
  steps: UnpictureSteps,
): Promise<PptxReimportResult> {
  const pl = ctx.payload;
  const u = pl.unpicture!;
  if (!(env.rasterEdit ?? RASTER_EDIT_ON)) {
    ctx.log('Make shapes editable is off on this hub: nothing changed');
    return answer(p0.id, { refused: 'gone' });
  }
  const slideOf = (p: Presentation) => p.sections.flatMap((s) => s.slides).find((sl) => sl.id === u.slideId);
  const s0 = slideOf(p0);
  const t = s0 ? unpictureTarget(s0, u.objectId, pl.hash) : ({ refused: 'gone' } as const);
  if ('refused' in t) {
    ctx.log(
      t.refused === 'whole'
        ? 'the slide is stored whole for its pre-made picture: nothing changed'
        : 'the picture is no longer on its slide, or was not drawn from this PowerPoint file: nothing changed',
    );
    return answer(p0.id, { refused: t.refused });
  }
  const pic = s0!.objects[t.at]!;
  const raster = pic.origin!.raster!;
  ctx.log(`making the shapes of a picture on deck slide ${t.index + 1} editable`);
  // The stored slides the conversion does not build share the size budget with it (as a re-import of one slide).
  let reserve = 0;
  let heavyReserve = 0;
  for (const sec of p0.sections)
    for (const sl of sec.slides)
      if (sl.id !== u.slideId) {
        reserve += slideBytes(sl);
        if (sl.prerender) heavyReserve += quickBytes(sl);
      }
  const nctx: JobCtx<PptxNativePayload> = {
    id: ctx.id,
    payload: {
      hash: pl.hash,
      name: p0.title,
      ...(pl.options ? { options: pl.options } : {}),
      ...(pl.deferrals ? { deferrals: pl.deferrals } : {}),
      done: { media: [], ...pl.done, presentationId: p0.id },
    },
    signal: ctx.signal,
    log: (m) => ctx.log(m),
    progress: (f) => ctx.progress(0.9 * f),
    setPayload: (np) => {
      nctx.payload = np;
      ctx.setPayload({ ...ctx.payload, ...(np.done ? { done: np.done } : {}) });
    },
  };
  let build: NativeBuild;
  try {
    build = await buildNative(deps, nctx, {
      ...env,
      only: () => new Set([t.index]),
      reserve,
      heavyReserve,
      putBack: {
        h: raster.h,
        n: raster.n,
        from: raster.from,
        ...(raster.refs ? { refs: raster.refs.map((r) => [...r] as [number, number, number]) } : {}),
      },
    });
  } catch (e) {
    if (ctx.signal.aborted || e instanceof JobDeferred) throw e;
    throw new Error(`The PowerPoint file could not be converted again: ${logSafe(errorMessage(e), 300)}`);
  }
  // B3: the deck's embedded faces the build measured with are written only with the revision it saves; every other
  // way out (refused, live now, deleted, another deck, a failed save) leaves the deck's faces as they were.
  try {
    const clips = [...new Set([...build.clipIds, ...build.clipsCreated])];
    const fresh = build.p.sections.flatMap((s) => s.slides).find((sl) => sl.pptx?.index === t.index);
    const put = build.putBack?.get(t.index);
    const geomPoints = geomPointsReader(deps);
    for (let attempt = 1; ; attempt++) {
      const cur = deps.lib.presentations.get(p0.id);
      if (!cur) {
        for (const id of clips) deps.media.queue(id);
        throw notFound('The presentation was deleted while its shapes were made editable');
      }
      const locked = deps.locked(cur.id);
      if (locked || (lo && steps.followUpActive(cur.id))) {
        for (const id of clips) deps.media.queue(id);
        if (locked) steps.deferWhileLocked(ctx);
        steps.deferWhileFollowUp();
      }
      if (steps.deckOf(cur) !== pl.hash)
        throw new Error('The presentation was changed to another PowerPoint file');
      const slide = slideOf(cur);
      const record = unpictureRecord(cur.kind, mediaMotion(deps.lib), build);
      const r =
        slide && fresh
          ? spliceUnpicture(slide, fresh, put, u.objectId, {
              deck: pl.hash,
              geomPoints,
              ...(record ? { record } : {}),
            })
          : ({ refused: slide ? 'changed' : 'gone' } as const);
      if ('refused' in r) {
        for (const id of clips) deps.media.queue(id);
        ctx.log(`the picture stays a picture (${r.refused}): nothing changed`);
        return answer(cur.id, { refused: r.refused });
      }
      const next: Presentation = {
        ...cur,
        sections: cur.sections.map((sec) => ({
          ...sec,
          slides: sec.slides.map((sl) => (sl.id === u.slideId ? r.slide : sl)),
        })),
      };
      const parsed = PresentationSchema.parse(next);
      try {
        const saved = writeTx(deps.lib.db, () => {
          const s = deps.lib.savePresentation(parsed, { expectedRev: cur.rev, by: steps.by });
          for (const id of clips) deps.media.queue(id);
          return s;
        });
        deps.lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
        await build.faces?.commit();
        ctx.log(
          `the picture is ${r.shapes} shape(s) again` +
            (r.placed === 'imported'
              ? ' (where they were imported: the picture had been resized, turned, flipped or cropped)'
              : '') +
            `; revision ${saved.rev}`,
        );
        ctx.progress(1);
        return answer(saved.id, { shapes: r.shapes, placed: r.placed }, saved.rev);
      } catch (e) {
        if (e instanceof HttpError && e.status === 409 && attempt < steps.saveTries) continue;
        throw e;
      }
    }
  } finally {
    await build.faces?.discard();
  }
}
