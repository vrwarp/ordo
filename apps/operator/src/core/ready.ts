import type { JsonStore } from '@ordo/cache';
import type { ManifestFile, Playlist } from '@ordo/domain';
import { isPastServiceDate, sortPlaylistsUpcoming } from '../lib/playlists.ts';

/*
 * "Get ready to run without the hub" (design/40 step 3): one look at every session to come, and one download for all of
 * them. What was ready and is not any more, because somebody added a picture since, is said by session.
 */

export type SessionReady = {
  id: string;
  name: string;
  /** `changed`: it was ready, and has files since that are not here. `stopped`: it cannot go live from this computer. */
  state: 'ready' | 'missing' | 'changed' | 'stopped';
  /** Files that are not on this computer. */
  missing: number;
  /** Why it is `stopped`. */
  error?: string;
};

export type Ready = {
  /** Somebody asked for it on this computer: it is kept up from then on. */
  on: boolean;
  /** Downloading: the session it is at. */
  at?: string;
  sessions: SessionReady[];
  /** Whether the library itself is kept here ("Keep me signed in"). */
  keeps: boolean;
  /** Bytes still to come, each file once; `free`: what the browser gives, where it says. */
  bytes: number;
  free?: number;
  /** The space does not do for `bytes`: nothing was downloaded. */
  full?: boolean;
};

const DAY = 86_400_000;
/** A playlist without a date is a session to come while somebody works on it. */
const UNDATED_DAYS = 30;
const MOST = 60;

/** The sessions a computer that leaves has to have: those with a date from today on, and what was made lately without one. */
export function sessionsToCome(playlists: readonly Playlist[], now: number, today?: string): Playlist[] {
  return sortPlaylistsUpcoming([...playlists], today)
    .filter((p) =>
      p.serviceDate
        ? !isPastServiceDate(p.serviceDate, today)
        : now - Date.parse(p.updatedAt ?? p.createdAt ?? '') < UNDATED_DAYS * DAY,
    )
    .slice(0, MOST);
}

/** The last session of those in a row from the first that can run without the hub. */
export const readyUntil = (r: Ready): SessionReady | undefined => {
  const first = r.sessions.findIndex((s) => s.state !== 'ready');
  return first < 0 ? r.sessions.at(-1) : r.sessions[first - 1];
};

export type ReadyDeps = {
  store: JsonStore;
  key: string;
  playlists(): readonly Playlist[];
  /** Its files; throws when it cannot go live from here. */
  files(playlistId: string): ManifestFile[];
  has(hash: string): Promise<boolean>;
  download(playlistId: string): Promise<void>;
  /** Downloads are possible, and nothing is live that they would disturb. */
  may(): boolean;
  keeps(): boolean;
  free(): Promise<number | undefined>;
  onChange(): void;
  now(): number;
};

type Saved = { on: boolean; done: string[] };

export class Readiness {
  value?: Ready;
  private d: ReadyDeps;
  private saved: Saved = { on: false, done: [] };
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private gone = false;

  constructor(d: ReadyDeps) {
    this.d = d;
  }

  async load(): Promise<void> {
    const s = await this.d.store.get<Saved>(this.d.key).catch(() => undefined);
    if (s && Array.isArray(s.done)) this.saved = { on: !!s.on, done: s.done };
    if (this.saved.on) this.lookSoon();
  }

  dispose(): void {
    this.gone = true;
    clearTimeout(this.timer);
  }

  /** Something changed that may matter: the library, a download, the hub. Nobody asked yet: nothing is looked at. */
  lookSoon(ms = 700): void {
    if (this.gone || !(this.saved.on || this.value)) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.look(), ms);
  }

  /** A good moment to fetch what is missing: the hub is back, or the service is over. */
  again(): void {
    if (this.saved.on && this.d.may()) void this.get();
  }

  async look(): Promise<Ready> {
    const { d } = this;
    const here = new Map<string, boolean>();
    const todo = new Map<string, number>();
    const sessions: SessionReady[] = [];
    for (const p of sessionsToCome(d.playlists(), d.now())) {
      const s: SessionReady = { id: p.id, name: p.name, state: 'ready', missing: 0 };
      try {
        const own = new Set<string>();
        for (const f of d.files(p.id)) {
          if (!here.has(f.hash)) here.set(f.hash, await d.has(f.hash).catch(() => false));
          if (here.get(f.hash) || own.has(f.hash)) continue;
          own.add(f.hash);
          todo.set(f.hash, Number.isFinite(f.bytes) ? Math.max(0, f.bytes) : 0);
        }
        s.missing = own.size;
        if (own.size) s.state = this.saved.done.includes(p.id) ? 'changed' : 'missing';
      } catch (e) {
        s.state = 'stopped';
        s.error = (e as Error).message;
      }
      sessions.push(s);
    }
    const free = await d.free().catch(() => undefined);
    if (this.saved.on) {
      const done = sessions.filter((s) => s.state === 'ready' || s.state === 'changed').map((s) => s.id);
      if (done.join() !== this.saved.done.join()) this.save({ on: true, done });
    }
    const bytes = [...todo.values()].reduce((a, b) => a + b, 0);
    return this.set({
      on: this.saved.on,
      sessions,
      keeps: d.keeps(),
      bytes,
      ...(this.saved.on && free !== undefined && bytes > free ? { full: true } : {}),
      ...(free === undefined ? {} : { free }),
    });
  }

  /** Download what every session needs, one after the other; again while it runs: the same one. */
  get(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = undefined;
      this.lookSoon(0);
    });
    return this.running;
  }

  private async run(): Promise<void> {
    if (!this.saved.on) this.save({ on: true, done: [] });
    const r = await this.look();
    if (r.full) return;
    for (const { id } of r.sessions) {
      if (this.gone || !this.d.may()) return;
      // As it is by now: what one session got, the next has as well.
      const s = this.value?.sessions.find((x) => x.id === id);
      if (!s || (s.state !== 'missing' && s.state !== 'changed')) continue;
      this.set({ ...this.value!, at: s.id });
      await this.d.download(s.id);
      const at = this.value?.at;
      await this.look();
      if (at) this.set({ ...this.value!, at });
    }
  }

  private save(s: Saved): void {
    this.saved = s;
    void this.d.store.set(this.d.key, s).catch(() => undefined);
  }

  private set(r: Ready): Ready {
    if (JSON.stringify(r) === JSON.stringify(this.value)) return r;
    this.value = r;
    this.d.onChange();
    return r;
  }
}
