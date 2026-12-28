/**
 * Which clips of a PowerPoint are imported, under which names, within which limits and with which warnings (design/27 §2
 * step 5; design/40 step 4). The hub and a browser without its hub use this one implementation; how a clip's bytes are
 * read and stored is each one's own (`ClipSource`): ffprobe and the media job there, WebCodecs and the browser's file
 * store here.
 */
import type { Slide } from '@ordo/domain';
import type { EmittedClip } from '@ordo/pptx-scene';
import { clipKey } from '@ordo/pptx-scene/media.ts';
import { place, sweep, unplace, wanted } from './pptx-core.ts';
import { logSafe } from './pptx-report.ts';

/** Where the clips' bytes are, and where they go. */
export type ClipSource = {
  /** Whether the part was read within the limits. */
  has(part: string): boolean;
  /** What its bytes are; undefined: neither a video nor a sound. */
  kindOf(part: string): 'video' | 'audio' | undefined;
  /**
   * Store one part, or the part of it `trim` keeps. `more`: it is stored again later, with another trim. Throws a
   * `ClipError` for what the person who imports is told, anything else for what only the log says (`failed`).
   */
  store(c: {
    part: string;
    kind: 'video' | 'audio';
    trim?: NonNullable<EmittedClip['trim']>;
    name: string;
    more: boolean;
  }): Promise<{ id: string; created: boolean; trimmed?: { startMs: number; endMs: number }; note?: string }>;
  /** Whether what an earlier run stored is still there. */
  still?(id: string): boolean;
  failed?(e: unknown): void;
};

/** One slide's clips on their way to version 1. */
export type ClipSlide = {
  /** `SlideRef.index`: 'slide N' in names and warnings is this plus one. */
  index: number;
  slide: Slide;
  clips: readonly EmittedClip[];
  /** A picture-class slide keeps only its sound (its objects wait for a LibreOffice page picture). */
  picture: boolean;
  /** The slide's notes (`Slide.pptx.notes`). */
  notes: string[];
};

export type ClipPlanOptions = {
  /** The presentation title, for the media names (already `logSafe`). */
  title: string;
  /** Clips (parts and trims) an import may store. */
  limit: number;
  /** Resume pairs [`clipKey`, media id], extended as clips are stored. */
  done: [string, string][];
  save: () => void;
  /** A `[warn]` line in the job log and the import log. */
  warn: (msg: string) => void;
  /** A line in the import log. */
  info: (msg: string) => void;
  signal?: AbortSignal;
};

/** What a browser found of one clip (`clipKey`): it plays there, or why its slide shows a still picture. */
export type ClipTry =
  | {
      ok: true;
      width?: number;
      height?: number;
      durationMs: number;
      /** The picture plays, the sound of it does not. */
      silent?: boolean;
      /** The part a converted file is. */
      trimmed?: { startMs: number; endMs: number };
    }
  | { ok: false; why: string };

/** The clips the slides of a scene use, once for each part and trim: what is tried before they are stored. */
export function clipUses(slides: readonly { clips?: readonly EmittedClip[] }[]): Map<string, EmittedClip> {
  const uses = new Map<string, EmittedClip>();
  for (const s of slides)
    for (const c of s.clips ?? [])
      if (c.part !== undefined && c.id !== undefined) uses.set(clipKey(c.part, c.trim), c);
  return uses;
}

/** Why a clip could not be imported, for its `[warn]` line. */
export class ClipError extends Error {}

/** Every clip the slides use is stored once for each part and trim, and its placeholder replaced by the media id. */
export class ClipPlan {
  /** Media ids this import uses for clips (never promoted to the presentation's background). */
  readonly used = new Set<string>();
  /** Media items this run created. */
  readonly created: string[] = [];
  private readonly ingests = new Map<string, Promise<string | ClipError>>();
  /** The keys stored (the first `limit` in slide order). */
  private readonly allowed = new Set<string>();
  /** How many keys still need each part. */
  private readonly uses = new Map<string, number>();
  private readonly source: ClipSource;
  private readonly o: ClipPlanOptions;
  constructor(source: ClipSource, o: ClipPlanOptions) {
    this.source = source;
    this.o = o;
  }

  /** Ingest every clip the slides use and replace their placeholders. */
  async apply(slides: readonly ClipSlide[]): Promise<void> {
    // Each key with its part (never parsed back out of the key: a part name may hold '#').
    const keys = new Map<string, string>();
    for (const s of slides)
      for (const c of s.clips)
        if (c.part !== undefined && c.id !== undefined && wanted(c, s.picture))
          keys.set(clipKey(c.part, c.trim), c.part);
    let over = 0;
    for (const [k, part] of keys) {
      if (this.allowed.size >= this.o.limit) {
        over++;
        continue;
      }
      this.allowed.add(k);
      if (this.source.has(part)) this.uses.set(part, (this.uses.get(part) ?? 0) + 1);
    }
    if (over)
      this.o.warn(
        `${over} clip(s) past the ${this.o.limit} (parts and trims) an import may store are not imported: their posters are shown`,
      );
    for (const s of slides) {
      for (const c of s.clips) {
        if (this.o.signal?.aborted) return;
        await this.one(s, c);
      }
      sweep(s.slide);
    }
  }

  private async one(s: ClipSlide, c: EmittedClip): Promise<void> {
    const n = s.index + 1;
    const what = c.kind === 'audio' ? 'sound' : 'video';
    const keeps = c.kind === 'audio' ? 'it does not play' : 'its poster is shown';
    if (c.role === 'linked') {
      this.o.warn(`slide ${n}: linked ${what} (${logSafe(c.external ?? '', 100)}) not imported: ${keeps}`);
      return;
    }
    if (c.role === 'missing') {
      this.o.warn(`slide ${n}: a ${what} is missing from the deck: ${keeps}`);
      return;
    }
    if (c.id === undefined || c.part === undefined) return;
    if (!wanted(c, s.picture)) {
      // A picture-class slide's page shows the poster: its video and motion background are left out.
      if (c.role === 'background' && s.slide.backgroundMediaId === c.id) delete s.slide.backgroundMediaId;
      return;
    }
    const got = await this.ingest(c, n);
    if (typeof got === 'string') {
      this.used.add(got);
      place(s, c, got);
      return;
    }
    this.o.warn(`slide ${n}: the ${what} could not be imported (${got.message}): ${keeps}`);
    s.notes.push(`the ${what} could not be imported: ${keeps}`);
    unplace(s, c);
  }

  /** The clip's media id (once per part and trim), or why it could not be imported. */
  private ingest(c: EmittedClip, n: number): Promise<string | ClipError> {
    const key = clipKey(c.part!, c.trim);
    let p = this.ingests.get(key);
    if (!p) {
      p = this.store(key, c, n).catch((e: unknown) => {
        if (e instanceof ClipError) return e;
        this.source.failed?.(e);
        return new ClipError('it could not be stored');
      });
      this.ingests.set(key, p);
    }
    return p;
  }

  private async store(key: string, c: EmittedClip, n: number): Promise<string> {
    const part = c.part!;
    if (!this.allowed.has(key))
      throw new ClipError(`past the ${this.o.limit} clips (parts and trims) an import may store`);
    const resumed = this.o.done.find(([k]) => k === key)?.[1];
    const left = this.uses.get(part) ?? 1;
    this.uses.set(part, left - 1);
    if (resumed !== undefined && this.source.still?.(resumed)) return resumed;
    if (!this.source.has(part)) throw new ClipError('past the clips or bytes an import may extract');
    const kind = this.source.kindOf(part);
    if (!kind) throw new ClipError('not a video or sound file');
    const what = c.kind === 'audio' ? 'sound' : 'video';
    const { id, created, trimmed, note } = await this.source.store({
      part,
      kind,
      ...(c.trim ? { trim: c.trim } : {}),
      name: `${this.o.title} – slide ${n} ${what}`.slice(0, 200),
      more: left > 1,
    });
    if (note) this.o.warn(`slide ${n}: the ${what} ${note}`);
    if (created) this.created.push(id);
    this.o.done.push([key, id]);
    this.o.save();
    this.o.info(
      `slide ${n}: ${what} ${created ? 'stored' : 'found already'}${trimmed ? `, trimmed to ${trimmed.startMs}-${trimmed.endMs} ms` : ''}`,
    );
    return id;
  }
}
