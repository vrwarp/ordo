/** What an assistant reads (design/51): the songs and plans of Booth, as they are now. Library process. */
import {
  type BandSong,
  bandSong,
  type Media,
  type Playlist,
  type Presentation,
  zonedParts,
} from '@ordo/domain';
import type { Library } from '../library.ts';
import { forAssistant } from './scripture.ts';

export type Song = {
  p: Presentation;
  band: BandSong;
  /** When it was last on the screens in a service, and how often in the last year. */
  sung?: { last: number; year: number; key?: string };
};

/** What the tools answer from. */
export type SongBook = {
  timeZone: string;
  songs: ReadonlyMap<string, Song>;
  bandSongs: ReadonlyMap<string, BandSong>;
  plans: readonly Playlist[];
  /** A deck or a song that Booth has; undefined: gone, or not shared with Booth. */
  presentation(id: string): Presentation | undefined;
  media(id: string): Media | undefined;
};

/** Songs read at once before the process answers somebody else. */
const TURN = 25;
/** The songs are let go when nobody asked for so long. */
const KEPT_MS = 10 * 60_000;

/** The song book, read from the library: a song is read again only when it was saved. */
export class SongBooks {
  private kept = new Map<string, { rev: number; p: Presentation; band: BandSong }>();
  private timer?: ReturnType<typeof setTimeout>;
  private lib: Library;
  private timeZone: () => string;
  constructor(lib: Library, timeZone: () => string) {
    this.lib = lib;
    this.timeZone = timeZone;
  }

  async read(now = Date.now()): Promise<SongBook> {
    const { lib } = this;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.kept.clear(), KEPT_MS);
    this.timer.unref();
    const rows = lib.db
      .prepare(`SELECT id, rev FROM presentations WHERE kind = 'song' AND archived = 0 ORDER BY title`)
      .all() as { id: string; rev: number }[];
    const sung = lib.band.lastPlayed(now);
    const songs = new Map<string, Song>();
    let read = 0;
    for (const { id, rev } of rows) {
      if (!lib.access.inBooth(id)) continue;
      let k = this.kept.get(id);
      if (k?.rev !== rev) {
        if (++read % TURN === 0) await new Promise((r) => setImmediate(r));
        const raw = lib.presentations.get(id);
        if (!raw) continue;
        const p = forAssistant(raw);
        k = { rev: raw.rev, p, band: bandSong(p) };
        this.kept.set(id, k);
      }
      songs.set(id, { p: k.p, band: k.band, ...(sung[id] ? { sung: sung[id] } : {}) });
    }
    for (const id of this.kept.keys()) if (!songs.has(id)) this.kept.delete(id);
    return {
      timeZone: this.timeZone(),
      songs,
      bandSongs: new Map([...songs].map(([id, s]) => [id, s.band])),
      plans: lib.playlists.list(),
      presentation: (id) =>
        songs.get(id)?.p ?? (lib.access.inBooth(id) ? lib.presentations.get(id) : undefined),
      media: (id) => lib.media.get(id),
    };
  }
}

/** The day at the church: 2027-01-03. */
export function dayAt(ms: number, timeZone: string): string {
  const z = zonedParts(ms, timeZone);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${z.year}-${two(z.month)}-${two(z.day)}`;
}
