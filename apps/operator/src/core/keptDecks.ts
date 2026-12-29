import type { JsonStore } from '@ordo/cache';
import type { ManifestFile } from '@ordo/domain';

/*
 * "Keep on this computer" (design/43): decks somebody takes along to a place without the internet. The words are in the
 * library's copy already; this keeps the files a show of the deck needs, follows the deck while the hub is there, and says
 * how far it is. Nothing here is asked of the hub but the files.
 */

export type KeptDeck = {
  /** `short`: the space does not do for it, and nothing was downloaded. `stopped`: no show can be made of the deck. */
  state: 'getting' | 'ready' | 'missing' | 'short' | 'stopped';
  files: number;
  bytes: number;
  /** Of `bytes`: what is here. */
  here: number;
  /** The names of what is not here. */
  missing: string[];
  /** Why it is `stopped`. */
  error?: string;
};
/** By the deck's id. */
export type KeptDecks = Record<string, KeptDeck>;

/** What a show of a deck needs. */
export type DeckNeeds = { files: ManifestFile[]; name(hash: string): string };

export type KeptDecksDeps = {
  store: Pick<JsonStore, 'get' | 'set'>;
  key(): string;
  /** Undefined: the deck is not in the library. Throws when no show can be made of it. */
  needs(deckId: string): DeckNeeds | undefined;
  has(hash: string): Promise<boolean>;
  /** Gets one file, saying how many bytes came so far, and rejects when that fails. */
  get(file: ManifestFile, tell: (bytes: number) => void): Promise<void>;
  drop(hash: string): Promise<void>;
  /** Files something else on this computer may use now: they are not dropped. */
  inUse(): ReadonlySet<string>;
  /** The library's copy is written to this computer now; false when it cannot be, or may not. */
  writeLibrary(): Promise<boolean>;
  /** The hub is there. */
  connected(): boolean;
  /** The library is as the hub has it: a deck that is not in it is gone. */
  sure(): boolean;
  free(): Promise<number | undefined>;
  onChange(): void;
};

/** What each kept deck had when it was last looked at, so that what it no longer uses can go. */
type Saved = Record<string, string[]>;

/** A download that failed with the hub there is tried again after this. */
const AGAIN_MS = 20_000;
const SOON_MS = 300;
/** Not filled to the brim: the browser needs some for itself. */
const SPARE = 20 * 1024 ** 2;

const size = (f: ManifestFile): number => (Number.isFinite(f.bytes) && f.bytes > 0 ? f.bytes : 0);

/** Nothing came for this long: the connection is only there by name. */
const SILENT_MS = 20_000;
const TELL_MS = 250;

/** A file of the hub, said as it comes: a long video would else stand still for minutes. */
export async function getFile(url: string, tell: (bytes: number) => void): Promise<Blob> {
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), SILENT_MS);
  try {
    const r = await fetch(url, { credentials: 'same-origin', signal: stop.signal });
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let came = 0;
    let told = 0;
    for (const reader = r.body.getReader(); ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(), SILENT_MS);
      parts.push(value as Uint8Array<ArrayBuffer>);
      came += value.byteLength;
      if (Date.now() - told > TELL_MS) {
        told = Date.now();
        tell(came);
      }
    }
    return new Blob(parts, { type: r.headers.get('content-type') ?? '' });
  } finally {
    clearTimeout(timer);
  }
}

export class KeptDeckFiles {
  value: KeptDecks = {};
  private d: KeptDecksDeps;
  private saved: Saved = {};
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private another = false;
  /** The library was written in this round. */
  private wrote = false;
  private loaded = false;
  /** The list on the disk is this one. */
  private written = true;
  private gone = false;

  constructor(d: KeptDecksDeps) {
    this.d = d;
  }

  async load(): Promise<void> {
    const s = await this.d.store.get<Saved>(this.d.key()).catch(() => undefined);
    if (s && typeof s === 'object')
      for (const [id, l] of Object.entries(s)) if (Array.isArray(l)) this.saved[id] ??= l;
    this.loaded = true;
    await this.look();
  }

  async keep(id: string): Promise<void> {
    this.saved[id] ??= [];
    this.set(id, this.value[id] ?? { state: 'getting', files: 0, bytes: 0, here: 0, missing: [] });
    await this.save();
    await this.look();
  }

  async letGo(id: string): Promise<void> {
    const had = this.saved[id];
    if (!had) return;
    delete this.saved[id];
    const { [id]: _, ...rest } = this.value;
    this.value = rest;
    this.d.onChange();
    await this.save();
    await this.drop(had);
  }

  /** Something may have changed: the library, or the hub is back. */
  lookSoon(ms = SOON_MS): void {
    if (this.gone || !this.loaded || !Object.keys(this.saved).length) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.look(), ms);
  }

  /** Looks at every kept deck, and gets what is missing. One at a time; asked again meanwhile, it goes round once more. */
  look(): Promise<void> {
    this.another = true;
    this.running ??= (async () => {
      while (this.another && !this.gone) {
        this.another = false;
        this.wrote = false;
        for (const id of Object.keys(this.saved)) await this.one(id);
      }
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  dispose(): void {
    this.gone = true;
    clearTimeout(this.timer);
  }

  private async one(id: string): Promise<void> {
    let needs: DeckNeeds | undefined;
    try {
      needs = this.d.needs(id);
    } catch (e) {
      this.set(id, {
        state: 'stopped',
        files: 0,
        bytes: 0,
        here: 0,
        missing: [],
        error: (e as Error).message,
      });
      return;
    }
    if (!needs) {
      if (this.d.sure()) await this.letGo(id);
      return;
    }
    const files = [...new Map(needs.files.map((f) => [f.hash, f])).values()];
    const bytes = files.reduce((n, f) => n + size(f), 0);
    const lacks = new Set<ManifestFile>();
    for (const f of files) if (!(await this.d.has(f.hash).catch(() => false))) lacks.add(f);
    let part = 0;
    const tell = (state: KeptDeck['state'], error?: string) => {
      const missing = [...new Set([...lacks].map((f) => needs.name(f.hash)))];
      const here = bytes - [...lacks].reduce((n, f) => n + size(f), 0) + part;
      this.set(id, { state, files: files.length, bytes, here, missing, ...(error ? { error } : {}) });
    };
    const off = () => this.gone || !this.saved[id];
    if (off()) return;
    if (lacks.size && !this.d.connected()) return tell('missing');
    if (lacks.size) {
      const free = await this.d.free().catch(() => undefined);
      const want = [...lacks].reduce((n, f) => n + size(f), 0);
      if (free !== undefined && want + SPARE > free) {
        this.lookSoon(AGAIN_MS);
        return tell('short');
      }
      tell('getting');
      // Written down first: what a closed page leaves behind is still known, and goes with the deck.
      const had = this.saved[id]!;
      this.saved[id] = [...new Set([...had, ...files.map((f) => f.hash)])];
      await this.save();
      let full = false;
      for (const f of [...lacks]) {
        if (off()) break;
        const came = (n: number) => {
          part = Math.min(n, size(f));
          if (!off()) tell('getting');
        };
        const ok = await this.d.get(f, came).then(
          () => true,
          (e: { name?: string } | undefined) => {
            // What the browser said it has is a guess: here it says that there is no more.
            full ||= e?.name === 'QuotaExceededError';
            return false;
          },
        );
        part = 0;
        if (ok) lacks.delete(f);
        else if (full || !this.d.connected()) break;
        if (!off()) tell('getting');
      }
      if (off()) {
        // Let go of while it came: what arrived since goes too.
        if (!this.gone) await this.drop(files.map((f) => f.hash));
        return;
      }
      if (lacks.size) {
        this.lookSoon(AGAIN_MS);
        return tell(full ? 'short' : 'missing');
      }
    }
    // Its words too, or it would not open tomorrow.
    if (!this.wrote && this.value[id]?.state !== 'ready' && this.d.connected() && this.d.sure()) {
      this.wrote = await this.d.writeLibrary().catch(() => false);
      if (!this.wrote) {
        this.lookSoon(AGAIN_MS);
        return tell('short');
      }
    }
    if (off()) return;
    const now = files.map((f) => f.hash);
    const old = this.saved[id]!.filter((h) => !now.includes(h));
    if (old.length || now.length !== this.saved[id]!.length) {
      this.saved[id] = now;
      await this.save();
      await this.drop(old);
    }
    if (!this.written && !(await this.save())) {
      this.lookSoon(AGAIN_MS);
      return tell('short');
    }
    tell('ready');
  }

  /** Away with these, but not with what another kept deck or something else here needs. */
  private async drop(hashes: readonly string[]): Promise<void> {
    const needed = new Set(Object.values(this.saved).flat());
    const used = this.d.inUse();
    for (const h of hashes) if (!needed.has(h) && !used.has(h)) await this.d.drop(h).catch(() => undefined);
  }

  private set(id: string, v: KeptDeck): void {
    if (!this.saved[id] || JSON.stringify(this.value[id]) === JSON.stringify(v)) return;
    this.value = { ...this.value, [id]: v };
    this.d.onChange();
  }

  /** False when the disk refused it: the deck would be forgotten when the computer is switched off. */
  private save(): Promise<boolean> {
    const s = Object.keys(this.saved).length ? this.saved : null;
    return Promise.resolve(this.d.store.set(this.d.key(), s)).then(
      () => (this.written = true),
      () => (this.written = false),
    );
  }
}
