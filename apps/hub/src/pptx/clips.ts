/**
 * The clips of a native import (design/27 §2 step 5, §8 "Hub"; M3 wave 2, M5 hub scope): embedded videos
 * and sounds become media items that play in place, or the slide's motion background.
 *
 * 1. **Spill and sniff** (`spillClips`, after the pictures): the scan's clip parts (`SceneScan.clips`, at
 *    most `PPTX_LIMITS.clips`) are spilled within what the pictures left of the spill budget, into a folder
 *    of their own, and each is sniffed (`store.ts` `sniff`): video or sound, which the batches use
 *    (`SceneTaskInput.mediaKinds`).
 * 2. **Ingest** (`ClipImport.apply`, before the pictures, so a failed motion background's poster is prepared
 *    like any picture): one media item per part and trim (`clipKey`), through the media hash index
 *    (`clipForFile`: hash plus trim, a failed item never reused), tagged `pptx`, named
 *    '<deck title> – slide N video' (or 'sound'), the extension never checked (part names are the deck's).
 *    At most `PPTX_LIMITS.clips` keys, in slide order, are stored (design/27 §12: the limit bounds the media
 *    items and jobs one deck creates, so one part with a trim per slide counts once per trim); the others
 *    keep their posters. Each part is hashed and probed once, and a part used by several keys is ingested
 *    from hard links (copies where links fail) until its last use.
 *    `p14:trim` is baked (`IngestOpts.trim`): its end is how much PowerPoint cuts from the end, so the clip
 *    is probed for its duration first. The media job is **not** queued here, and never awaited: the job
 *    queues it once version 1 and its LibreOffice follow-up are saved (`MediaService.queue`, after the
 *    follow-up), so LibreOffice never waits behind the deck's own transcodes.
 * 3. **Placeholders** (`pptxmedia:clip<n>`) are replaced by the media ids. A clip that cannot be imported
 *    (linked, missing, past the limits, not a video or sound, unreadable) gives a `[warn]` line in the job
 *    log and the import log, and its object stays a poster: `play` removed, `Slide.audio` dropped, a motion
 *    background's poster put back at the bottom of the slide. A clip that fails later, in its media job, is
 *    left in place: goLive treats slide clips as optional and shows the poster (§8 "Domain").
 *
 * Resume pairs [`clipKey`, media id] (`PptxNativeProgress.clips`) make a re-run reuse what it stored.
 */
import { copyFile, link, mkdtemp, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { ClipError, ClipPlan, type ClipSlide, type ClipSource } from '@ordo/importers/pptx-clips.ts';
import type { EmittedClip } from '@ordo/pptx-scene';
import { errorMessage } from '../errors.ts';
import { probe } from '../media/ffmpeg.ts';
import { normTrim } from '../media/service.ts';
import { hashFile, readHead, sniff } from '../store.ts';
import { spillDeckParts } from './deckParts.ts';
import { clipForFile } from './mediaParts.ts';
import { PPTX_LIMITS, type PptxDeps } from './shared.ts';

/** A spilled clip part and what its bytes are. */
export type ClipFile = { file: string; kind?: 'video' | 'audio' };

/**
 * Step 1: the scan's clip parts spilled within `bytesLeft` of the spill budget and sniffed: [part, file and
 * kind]; `skipped` counts parts past the limits. The files go in a new folder under `dir`: every spill names
 * its files `entry-N<part's extension>` from 1 (`extractZip`), so clips spilled beside the pictures would
 * overwrite a picture whose part has the same extension, and the rename below would take away the picture
 * of a part that is both a picture and a clip.
 */
export async function spillClips(
  deck: string,
  dir: string,
  parts: readonly string[],
  bytesLeft: number,
  signal: AbortSignal,
): Promise<{ files: Map<string, ClipFile>; skipped: number }> {
  if (!parts.length) return { files: new Map(), skipped: 0 };
  const own = await mkdtemp(join(dir, 'clips-'));
  const spilled = await spillDeckParts(deck, own, parts, signal, {
    parts: PPTX_LIMITS.clips,
    bytes: bytesLeft,
  });
  const files = new Map<string, ClipFile>();
  let n = 0;
  for (const [part, spilledFile] of spilled.files) {
    let kind: ClipFile['kind'];
    let file = spilledFile;
    try {
      const s = sniff(await readHead(spilledFile));
      if (s?.kind === 'video' || s?.kind === 'audio') kind = s.kind;
      // Named by what the bytes are, never by the part (a part named *.m3u8 or *.sdp must not pick
      // ffprobe's demuxer when the clip's length is probed).
      const named = join(own, `clip-${++n}.${kind ? s!.ext : 'bin'}`);
      await rename(spilledFile, named);
      file = named;
    } catch {
      kind = undefined; // unreadable: the ingest says so
    }
    files.set(part, { file, ...(kind ? { kind } : {}) });
  }
  return { files, skipped: spilled.skippedCount };
}

export type { ClipSlide };

export type ClipImportOptions = {
  /** The presentation title, for the media names (already `logSafe`). */
  title: string;
  files: Map<string, ClipFile>;
  /** Resume pairs [`clipKey`, media id], extended as clips are stored. */
  done: [string, string][];
  save: () => void;
  /** A `[warn]` line in the job log and the import log. */
  warn: (msg: string) => void;
  /** A line in the import log. */
  info: (msg: string) => void;
  /** Where copies of a part used twice (whole and trimmed) are made. */
  dir: string;
  probeMs: number;
  signal: AbortSignal;
};

/** Step 2-3 (see the module comment): `ClipPlan` over the spilled files, ffprobe and the media service. */
export class ClipImport extends ClipPlan {
  constructor(deps: PptxDeps, o: ClipImportOptions) {
    super(new SpilledClips(deps, o), { ...o, limit: PPTX_LIMITS.clips });
  }
}

/**
 * The spilled clip parts on their way into the media service. `ClipPlan.created`: their jobs are not queued; should the
 * import fail before version 1 is saved, the job queues them anyway (`MediaService.queue`), so no item is left waiting for a
 * job that never comes; a re-import of the deck finds them through the hash index.
 */
class SpilledClips implements ClipSource {
  /** Per part: its hash and its duration, each read once whatever the number of trims. */
  private readonly hashes = new Map<string, Promise<{ hash: string; bytes: number }>>();
  private readonly durations = new Map<string, Promise<number | undefined>>();
  private copies = 0;

  private readonly deps: PptxDeps;
  private readonly o: ClipImportOptions;
  constructor(deps: PptxDeps, o: ClipImportOptions) {
    this.deps = deps;
    this.o = o;
  }

  has(part: string): boolean {
    return this.o.files.has(part);
  }
  kindOf(part: string): 'video' | 'audio' | undefined {
    return this.o.files.get(part)?.kind;
  }
  still(id: string): boolean {
    const prior = this.deps.lib.media.get(id);
    return !!prior && prior.state !== 'failed';
  }
  failed(e: unknown): void {
    // The hub's log has the error; the job log and the import log never get a scratch path.
    this.deps.log.warn({ err: errorMessage(e) }, 'pptx clip not stored');
  }

  async store(c: Parameters<ClipSource['store']>[0]): ReturnType<ClipSource['store']> {
    const f = this.o.files.get(c.part)!;
    const trim = c.trim ? await this.trimOf(c.part, f.file, c.trim) : undefined;
    const hashed = await this.hashOf(c.part, f.file);
    // A part used by several keys (whole and trimmed) is ingested from a link until its last use.
    let file = f.file;
    if (c.more) {
      file = join(this.o.dir, `clip-copy-${++this.copies}`);
      await link(f.file, file).catch(() => copyFile(f.file, file));
    }
    const { media, created } = await clipForFile(this.deps, file, {
      name: c.name,
      tags: ['pptx'],
      hashed,
      ...(trim ? { trim } : {}),
    });
    return { id: media.id, created, ...(trim ? { trimmed: trim } : {}) };
  }

  /** The part's hash and size, read once (before its last use takes the file). */
  private hashOf(part: string, file: string): Promise<{ hash: string; bytes: number }> {
    let h = this.hashes.get(part);
    if (!h) {
      h = hashFile(file);
      this.hashes.set(part, h);
    }
    return h;
  }

  /**
   * `p14:trim` as the part kept: PowerPoint's `end` is how much is cut from the end, so the clip's duration
   * is probed, once per part. A trim that keeps nothing is ignored (the whole clip plays), as `normTrim` does.
   */
  private async trimOf(
    part: string,
    file: string,
    t: NonNullable<EmittedClip['trim']>,
  ): Promise<{ startMs: number; endMs: number } | undefined> {
    let d = this.durations.get(part);
    if (!d) {
      d = probe(file, this.o.probeMs).then(
        (x) => x.durationMs,
        () => undefined,
      );
      this.durations.set(part, d);
    }
    const durationMs = await d;
    if (durationMs === undefined) throw new ClipError('its length could not be read');
    const trim = normTrim({ startMs: t.startMs, endMs: durationMs - t.endCutMs });
    if (!trim) this.o.info('a clip trimmed to nothing plays whole');
    return trim;
  }
}
