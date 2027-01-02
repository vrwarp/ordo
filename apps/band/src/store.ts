/**
 * The band's page on one iPad (design/44 §5): what lies on it, what was written on it and has not been sent, and what it
 * hears of the others. The page draws from here and never waits for the network.
 */
import { ApiFailure, api, appHeaders, BandTalk, DEMO, hubPath, setApiApp, setApiRoom } from '@ordo/client';
import {
  type BandBundle,
  type BandData,
  type BandDoc,
  type BandKind,
  type BandLive,
  type BandMe,
  type BandNow,
  type BandPlan,
  type BandPut,
  type BandSaid,
  type BandSay,
  type BandSong,
  type BandWhoAmI,
  type BandWord,
  backText,
  currentPlans,
  dataOf,
  newId,
  type PlannedSong,
  pdfFiles,
  planSong,
  saidText,
  type SongItem,
  startsWith,
  type Step,
  type ToldSong,
  toldNow,
  triedOf,
  wasOf,
  withSaid,
} from '@ordo/domain';
import { API_PREFIX, BAND_ROUTES, type BandRoomInfo, NO_ROOM } from '@ordo/protocol';
import { useSyncExternalStore } from 'react';
import * as db from './db.ts';
import { demoPath } from './demo.ts';

/** What stands between this iPad and the hub (NET-2). `gone`: its access has ended. */
export type Net = 'start' | 'ok' | 'offline' | 'nohub' | 'signin' | 'denied' | 'gone';
type PlanChange = { plan: string; id: string; change: BandSaid & { item: string } };
/** What was tried while somebody led on this iPad, or is being said now. */
export type Notice = { id: string; text: string; undo?: { label: string; run: () => void }; tone?: 'bad' };

/** The day this iPad's access ended, said until somebody signs in or the day is over. */
const GONE = 'ordo.band.gone';
/** The room that was chosen, for the day. */
const ROOM = 'ordo.band.room';
/** A copy that nobody renewed ends after so long (ACC-2). */
const COPY_DAYS = 120;
const DAY = 86_400_000;
const FILES_AT_ONCE = 3;

/** The day here, as a plan has it. */
export const today = (at = Date.now()): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** This iPad's own name in the talk of the band; ids of an introduction hold sixteen characters at most. */
function device(): string {
  try {
    // In the demo each tab is an iPad of its own.
    const kept = DEMO ? sessionStorage : localStorage;
    let id = kept.getItem('ordo.band.device');
    if (!id || id.startsWith('booth')) {
      id = newId()
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 14);
      kept.setItem('ordo.band.device', id);
    }
    return id;
  } catch {
    return newId()
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 14);
  }
}

const docKey = (d: { kind: string; id: string }) => `${d.kind}:${d.id}`;

export class Band {
  ready = false;
  net: Net = 'start';
  /** When this iPad last had everything the hub knew. */
  at = 0;
  me?: BandWhoAmI;
  songs = new Map<string, BandSong>();
  plans: BandPlan[] = [];
  docs = new Map<string, BandDoc>();
  outbox: BandPut[] = [];
  /** Changes of saved plans that wait for the hub. */
  later: PlanChange[] = [];
  played: BandBundle['played'] = {};
  files = new Set<string>();
  /** The iPad deleted the copy: when it had been made (SET-10). */
  lost?: number;
  hubLive = false;
  readonly device = device();
  talk?: BandTalk;
  now: BandNow = { live: { items: [] } };
  notice?: Notice;
  /** Why the hub sent it away, in its words. */
  why?: string;
  room: { used: number; free: number } | undefined;
  private subs = new Set<() => void>();
  private v = 0;
  private syncing?: Promise<void>;
  private again = false;
  private fetching = false;
  private drops: number[] = [];
  /** After three losses in five minutes nothing moves by itself until somebody touches (CONN-5). */
  shaky = false;
  private words: ((w: BandWord[]) => void)[] = [];
  private saved: Promise<unknown> = Promise.resolve();

  // ---- to React ----
  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };
  version = () => this.v;
  bump = (): void => {
    this.v++;
    for (const f of this.subs) f();
  };

  // ---- the start ----
  async start(): Promise<void> {
    setApiApp('booth');
    try {
      const [kept, songs, files] = await Promise.all([
        db.get<Kept>('kv', 'kept'),
        db.all<BandSong>('songs'),
        db.keys('files'),
      ]);
      const old = kept && Date.now() - kept.at > COPY_DAYS * DAY;
      if (old) await db.wipe();
      else if (kept) {
        this.at = kept.at;
        this.me = kept.me;
        this.plans = kept.plans;
        this.docs = new Map(kept.docs.map((d) => [docKey(d), d]));
        this.outbox = kept.outbox;
        this.later = kept.later ?? [];
        this.played = kept.played;
        this.songs = new Map(songs.map((s) => [s.id, s]));
        this.files = new Set(files);
      } else {
        const was = Number(localStorage.getItem('ordo.band.copy'));
        if (was) this.lost = was;
      }
    } catch {
      // No room for a copy here, a private window perhaps: the page works as long as it is open.
    }
    this.ready = true;
    try {
      if (!this.me && localStorage.getItem(GONE) === today()) this.net = 'gone';
      const r = JSON.parse(localStorage.getItem(ROOM) ?? 'null') as { id: string; day: string } | null;
      if (r?.day === today()) {
        setApiRoom(r.id);
        this.here = r.id;
        this.chosen = true;
      }
    } catch {
      // The first room.
    }
    void navigator.storage?.persist?.();
    this.listen(await db.get<string>('kv', 'key').catch(() => undefined));
    this.bump();
    await this.sync();
    addEventListener('online', () => this.wake());
    addEventListener('pageshow', () => this.wake());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.wake();
    });
    setInterval(() => {
      if (document.visibilityState === 'visible') void this.sync();
    }, 60_000);
  }
  private wake(): void {
    this.talk?.wake();
    void this.sync();
  }

  // ---- which room (FOLL-9) ----
  /** The church's rooms, when there are several, and what runs in each. */
  rooms: BandRoomInfo[] = [];
  /** The room this iPad goes with. */
  here: string | undefined;
  /** Somebody said so today; else it is the first one. */
  chosen = false;
  /** Two services run, and nobody has said which one is ours: it is asked, and never decided by itself. */
  askRoom(): BandRoomInfo[] {
    const run = this.rooms.filter((r) => r.runs);
    const other = run.some((r) => r.id !== this.here);
    return !this.chosen && other ? run : [];
  }
  goToRoom(id: string): void {
    localStorage.setItem(ROOM, JSON.stringify({ id, day: today() }));
    this.chosen = true;
    if (id === this.here) {
      this.bump();
      return;
    }
    this.here = id;
    setApiRoom(id);
    // The band of the other room is another one: nothing of this one is taken along.
    this.talk?.close();
    this.now = { live: { items: [] } };
    this.listen(this.key);
    this.bump();
  }
  private key?: string;
  private listen(key?: string): void {
    this.key = key;
    const talk = new BandTalk({
      me: this.device,
      by: () => this.name(),
      hub: demoPath(this.device) ?? ((h) => hubPath(h, this.device)),
      ...(key ? { key } : {}),
      onKey: (k) => {
        this.key = k;
        void db.put('kv', [['key', k]]).catch(() => {});
      },
      onRooms: (m) => {
        this.rooms = m.rooms;
        this.here = m.here;
        this.bump();
      },
      here: () => ({
        ...(this.mine().instrument ? { instrument: this.mine().instrument } : {}),
        turns: this.mine().turns ?? 'band',
        follows: this.follows,
        upTo: this.upTo(),
      }),
      onPoke: () => void this.sync(),
      onHub: (up, why) => {
        // What changed while it was away was said to those who were there.
        if (up && !this.hubLive && this.at) void this.sync();
        if (this.hubLive && !up) {
          const t = Date.now();
          this.drops = [...this.drops.filter((x) => t - x < 5 * 60_000), t];
          if (this.drops.length >= 3) this.shaky = true;
        }
        this.hubLive = up;
        if (why) this.refused(why);
        else if (up && this.net !== 'ok') void this.sync();
        this.bump();
      },
      onHeard: (w) => {
        for (const f of this.words) f(w);
        this.heard(w);
      },
      onChange: () => this.look(),
    });
    this.talk = talk;
    addEventListener('pagehide', () => this.talk === talk && talk.say({ k: 'here', bye: true }));
  }
  /** Whether the open chart goes with the band; the page says it. */
  follows = false;
  /** How many others this iPad hears directly. */
  private near = 0;
  private look(): void {
    const next = this.talk?.room.now(Date.now()) ?? { live: { items: [] } };
    const near = this.talk?.linked() ?? 0;
    if (near === this.near && JSON.stringify(next) === JSON.stringify(this.now)) return;
    this.near = near;
    this.now = next;
    this.bump();
  }
  onWords(f: (w: BandWord[]) => void): () => void {
    this.words.push(f);
    return () => {
      this.words = this.words.filter((x) => x !== f);
    };
  }
  private upTo(): number {
    const run = this.now.live.run ?? this.now.live.plan;
    return (run && this.talk?.room.changesOf(run).at(-1)?.c) || 0;
  }

  /** A word that is more than where the band is: who changed what, a song nobody planned. */
  private heard(words: BandWord[]): void {
    for (const w of words) {
      if (w.k === 'song') {
        const s = w.song as BandSong;
        if (s.id && Array.isArray(s.sections)) this.keepSong(s);
      }
      if (w.k === 'want') {
        const s = this.songs.get(w.song);
        if (s && s.rev >= w.rev) setTimeout(() => this.give(s), Math.random() * 400);
      }
      if (w.dev === this.device || Date.now() + (this.talk?.ahead ?? 0) - w.c > 60_000) continue;
      if (w.k === 'change') this.tellChange(w);
      if (w.k === 'lead' && this.iLed) {
        const plan = w.plan;
        this.iLed = false;
        this.tell(`${w.by} leads now.`, { label: 'Take it back', run: () => this.lead(plan) });
      }
    }
  }
  private given = new Map<string, number>();
  /** Only one of those who have it gives it. */
  private give(s: BandSong): void {
    if (Date.now() - (this.given.get(s.id) ?? 0) < 5000) return;
    this.given.set(s.id, Date.now());
    this.talk?.say({ k: 'song', song: s });
  }
  private keepSong(s: BandSong): void {
    this.given.set(s.id, Date.now());
    if ((this.songs.get(s.id)?.rev ?? -1) >= s.rev) return;
    this.songs.set(s.id, s);
    void db.put('songs', [[s.id, s]]).catch(() => {});
    this.bump();
  }

  // ---- with the hub ----
  sync(): Promise<void> {
    if (this.syncing) {
      this.again = true;
      return this.syncing;
    }
    this.syncing = this.syncOnce().finally(() => {
      this.syncing = undefined;
      if (this.again) {
        this.again = false;
        void this.sync();
      }
    });
    return this.syncing;
  }
  /** The sets that are on this device, for "Who has it" (BAND-1). */
  private onDevice() {
    return this.current()
      .slice(0, 50)
      .map((p) => ({ plan: p.id, rev: p.rev, ready: this.lacks(p) === 0 }));
  }
  private async syncOnce(): Promise<void> {
    const has = this.onDevice();
    const sent = [...this.outbox];
    const changes = [...this.later];
    try {
      for (const c of changes) {
        await api(BAND_ROUTES.plan, { method: 'POST', json: { plan: c.plan, changes: [c.change] } }).catch(
          (e) => {
            // The set or the song is gone: nothing to change any more.
            if (!(e instanceof ApiFailure) || !e.status || e.status >= 500 || e.status === 401) throw e;
          },
        );
        this.later = this.later.filter((x) => x.id !== c.id);
      }
      const b = await api<BandBundle>(BAND_ROUTES.sync, {
        method: 'POST',
        json: {
          songs: Object.fromEntries([...this.songs.values()].map((s) => [s.id, s.rev])),
          put: sent,
          device: this.device,
          has,
          ...(this.mine().instrument ? { instrument: this.mine().instrument } : {}),
        },
      });
      await this.take(b, sent);
      // What came with this is said at once: an iPad that is closed now has the set all the same.
      void this.fetchFiles().then(() => {
        if (this.net === 'ok' && JSON.stringify(this.onDevice()) !== JSON.stringify(has)) void this.sync();
      });
    } catch (e) {
      this.refused(e);
    }
    this.bump();
  }
  private async take(b: BandBundle, sent: readonly BandPut[]): Promise<void> {
    const other = this.me && this.me.id !== b.me.id;
    this.outbox = this.outbox.filter((p) => !sent.includes(p));
    if (other) this.outbox = [];
    this.net = 'ok';
    this.why = undefined;
    this.lost = undefined;
    localStorage.removeItem(GONE);
    this.at = Date.now();
    this.me = b.me;
    const has = new Set(b.has);
    // What is open stays on the screen, even if the library lost it.
    const gone = [...this.songs.keys()].filter((id) => !has.has(id) && !this.open.has(id));
    for (const id of gone) this.songs.delete(id);
    for (const s of b.songs) this.songs.set(s.id, s);
    this.plans = b.plans;
    this.docs = new Map(b.docs.map((d) => [docKey(d), d]));
    for (const p of this.outbox) this.place(p);
    this.played = b.played;
    try {
      if (gone.length) await db.del('songs', gone);
      if (b.songs.length)
        await db.put(
          'songs',
          b.songs.map((s) => [s.id, s] as const),
        );
      await this.keep();
      localStorage.setItem('ordo.band.copy', String(this.at));
    } catch {
      this.tell(
        'This iPad has no room for the charts. Delete something, or what is open is lost with the page.',
        undefined,
        'bad',
      );
    }
  }
  /** Songs that are on the screen now. */
  readonly open = new Set<string>();

  private refused(e: unknown): void {
    const s = e instanceof ApiFailure ? e.status : 0;
    const code = e instanceof ApiFailure ? e.code : '';
    if (code === NO_ROOM) {
      // The room is no longer there: it is asked again.
      localStorage.removeItem(ROOM);
      setApiRoom(undefined);
      this.chosen = false;
      this.here = undefined;
      return;
    }
    // Said once, it stays said: the copy is gone by then, and with it who this was.
    if (s === 401)
      this.net = this.net === 'gone' || this.me?.guest || code === 'band_ended' ? 'gone' : 'signin';
    else if (s === 403)
      this.net = this.net === 'gone' || code === 'band_ended' || this.me ? 'gone' : 'denied';
    else this.net = navigator.onLine === false ? 'offline' : 'nohub';
    if (e instanceof ApiFailure && s) this.why = e.message;
    if (this.net === 'gone') {
      // With the copy goes who this was: a page opened after it would only ask for a sign-in.
      void this.leave();
      localStorage.setItem(GONE, today());
    }
  }
  /** The access has ended: the copy goes, but no chart goes from under somebody who plays (ACC-2, ALL-1). */
  async leave(): Promise<void> {
    if (this.open.size && this.now.live.from === 'service') return;
    this.songs.clear();
    this.plans = [];
    this.docs.clear();
    this.outbox = [];
    this.later = [];
    this.files.clear();
    this.me = undefined;
    this.at = 0;
    try {
      localStorage.removeItem('ordo.band.copy');
      localStorage.removeItem(GONE);
      await db.wipe();
    } catch {
      // Nothing was kept.
    }
    this.bump();
  }

  private keep(): Promise<unknown> {
    const kept: Kept = {
      at: this.at,
      me: this.me,
      plans: this.plans,
      docs: [...this.docs.values()],
      outbox: this.outbox,
      later: this.later,
      played: this.played,
    };
    this.saved = this.saved.catch(() => {}).then(() => db.put('kv', [['kept', kept]]));
    return this.saved;
  }

  // ---- PDFs ----
  /** The pages the sets to come need, the next set first (SET-2, SET-5). */
  needs(p: BandPlan): string[] {
    return [
      ...new Set(
        p.items.flatMap((it) =>
          it.kind === 'presentation' ? pdfFiles(this.songs.get(it.presentationId)?.pdfs) : [],
        ),
      ),
    ];
  }
  /** How much of a set is not on this iPad yet. */
  lacks(p: BandPlan): number {
    return (
      this.needs(p).filter((h) => !this.files.has(h)).length +
      p.items.filter((it) => it.kind === 'presentation' && !this.songs.has(it.presentationId)).length
    );
  }
  private async fetchFiles(): Promise<void> {
    if (this.fetching) return;
    this.fetching = true;
    try {
      const sets = this.current();
      const want = [...new Set(sets.flatMap((p) => this.needs(p)))];
      const wanted = new Set(want);
      const open = want.filter((h) => !this.files.has(h));
      const one = async () => {
        for (let h = open.shift(); h; h = open.shift()) {
          const res = await fetch(`${API_PREFIX}${BAND_ROUTES.files}/${h}`, { headers: appHeaders() });
          if (!res.ok) continue;
          const blob = await res.blob();
          await this.room4(() => db.put('files', [[h!, blob]]), wanted);
          this.files.add(h);
          this.bump();
        }
      };
      await Promise.all(Array.from({ length: FILES_AT_ONCE }, one));
      const est = await navigator.storage?.estimate?.();
      if (est?.quota) this.room = { used: est.usage ?? 0, free: est.quota - (est.usage ?? 0) };
    } catch {
      // It goes on where it stopped, the next time.
    }
    this.fetching = false;
    this.bump();
  }
  /** With no room left, what no set to come needs goes first (SET-6). */
  private async room4(f: () => Promise<unknown>, wanted: ReadonlySet<string>): Promise<void> {
    try {
      await f();
    } catch {
      const old = [...this.files].filter((h) => !wanted.has(h));
      if (!old.length) throw new Error('full');
      await db.del('files', old);
      for (const h of old) this.files.delete(h);
      await f();
    }
  }
  /** The picture of one page: from here, or from the hub for a song of no set. */
  async page(hash: string): Promise<Blob | undefined> {
    const here = await db.get<Blob>('files', hash).catch(() => undefined);
    if (here) return here;
    const res = await fetch(`${API_PREFIX}${BAND_ROUTES.files}/${hash}`, { headers: appHeaders() }).catch(
      () => undefined,
    );
    return res?.ok ? res.blob() : undefined;
  }

  // ---- who reads ----
  name(): string {
    return this.me?.name || 'Somebody';
  }
  /**
   * Said on this iPad, by the device: two people can have one name, with a PIN alone nobody has any, and what somebody
   * says on their phone is news to their iPad on the stand.
   */
  saidHere(w: { dev?: string; by?: string }): boolean {
    return w.dev ? w.dev === this.device : w.by === this.name();
  }
  doc<K extends BandKind>(kind: K, id: string): BandData[K] | undefined {
    const d = this.docs.get(`${kind}:${id}`);
    return d && !d.gone ? dataOf(d, kind) : undefined;
  }
  list<K extends BandKind>(kind: K): { doc: BandDoc; data: BandData[K] }[] {
    return [...this.docs.values()].flatMap((doc) => {
      const data = doc.gone ? undefined : dataOf(doc, kind);
      return data ? [{ doc, data }] : [];
    });
  }
  mine(): BandMe {
    const own = this.doc('me', 'me') ?? {};
    return own.instrument ? { ...startsWith[own.instrument], ...own } : own;
  }
  private place(p: BandPut): void {
    const key = docKey(p);
    const was = this.docs.get(key);
    if (p.gone) this.docs.delete(key);
    else
      this.docs.set(key, {
        kind: p.kind,
        id: p.id,
        who: p.who,
        rev: was?.rev ?? 0,
        at: Date.now(),
        by: this.name(),
        data: p.data,
      });
  }
  /** Writes it here at once, and to the hub as soon as there is one (NOTE-4). */
  write<K extends BandKind>(
    kind: K,
    id: string,
    data: BandData[K] | undefined,
    who: 'me' | 'all' = 'me',
  ): void {
    const was = this.docs.get(`${kind}:${id}`);
    const old = this.outbox.find((p) => p.kind === kind && p.id === id);
    const put: BandPut = {
      kind,
      id,
      who: was?.who ?? who,
      base: old?.base ?? was?.rev ?? 0,
      data: data ?? null,
      ...(data === undefined ? { gone: true } : {}),
    };
    this.outbox = [...this.outbox.filter((p) => p !== old), put];
    this.place(put);
    void this.keep().catch(() => {});
    this.bump();
    void this.sync();
  }
  setMe(p: Partial<BandMe>): void {
    this.write('me', 'me', { ...(this.doc('me', 'me') ?? {}), ...p });
    this.talk?.here();
  }

  // ---- the sets ----
  current(): BandPlan[] {
    return currentPlans(this.plans, today());
  }
  /** The set to open first: the one that is played, else the next one. */
  next(): BandPlan | undefined {
    const { live } = this.now;
    if (live.plan) {
      const p = this.planOf(live.plan);
      if (p) return p;
    }
    // The demo's sample service has no date: it is as old as the day it was made.
    return this.current()[0] ?? (DEMO ? this.plans[0] : undefined);
  }
  planOf(id: string): BandPlan | undefined {
    const p = this.plans.find((x) => x.id === id);
    const { live } = this.now;
    if (live.from !== 'service' || live.plan !== id) return p;
    // The service has the last word on what is in it; without the hub it is all there is (CONN-6).
    return {
      id,
      rev: p?.rev ?? 0,
      name: live.name ?? p?.name ?? '',
      ...(p?.serviceDate ? { serviceDate: p.serviceDate } : {}),
      ...(p?.serviceTime ? { serviceTime: p.serviceTime } : {}),
      ...(p?.band ? { band: p.band } : {}),
      items: live.items.map((it) =>
        it.song
          ? {
              id: it.id,
              kind: 'presentation',
              presentationId: it.song,
              ...(it.sections ? { sections: it.sections } : {}),
              ...(it.band ? { band: it.band } : {}),
              ...(it.skipped ? { skipped: true } : {}),
            }
          : { id: it.id, kind: 'other', title: it.title },
      ) as BandPlan['items'],
    };
  }
  /** Sends every iPad a song as the next one, or takes it back (LIVE-5). */
  sendNext(next: { song: string; title: string; key?: string } | null): void {
    const run = this.now.live.run ?? this.now.live.plan;
    this.say({ k: 'next', next, ...(run ? { run } : {}) });
  }
  /** The run a change belongs to while this set is played or led. */
  runOf(plan: string): BandLive | undefined {
    const { live, led } = this.now;
    if (live.plan === plan && (live.from === 'service' || live.lead)) return live;
    return led?.plan === plan ? led : undefined;
  }
  /** The items of a set as they are now, with what somebody has just said for everyone. */
  itemsOf(p: BandPlan): BandPlan['items'] {
    const said = { ...this.runOf(p.id)?.changed };
    for (const l of this.later)
      if (l.plan === p.id) said[l.change.item] = { ...said[l.change.item], ...l.change };
    return p.items.map((it) => {
      const c = said[it.id];
      return c && it.kind === 'presentation' ? withSaid(it, c) : it;
    });
  }
  private same = new Map<string, { as: string; song: PlannedSong }>();
  /** The songs of a set, each the same object for as long as nothing of it changed: what draws them compares by that. */
  songsOf(p: BandPlan): PlannedSong[] {
    return this.itemsOf(p).flatMap((it) => {
      const s = it.kind === 'presentation' ? this.songs.get(it.presentationId) : undefined;
      if (!s) return [];
      const as = `${s.rev}${JSON.stringify(it)}`;
      const had = this.same.get(it.id);
      if (had?.as === as) return [had.song];
      const song = planSong(it as SongItem, s);
      this.same.set(it.id, { as, song });
      return [song];
    });
  }
  told(p: BandPlan): ToldSong[] {
    return toldNow({ items: this.itemsOf(p) as never }, this.songs);
  }
  /** Asks the others for songs of the service that are not here, or are older than it has them. */
  askForSongs(): void {
    for (const it of this.now.live.items)
      if (it.song && !this.songs.has(it.song)) this.want(it.song, it.rev ?? 0);
    const n = this.now.live.next;
    if (n && !this.songs.has(n.song)) this.want(n.song, 0);
  }
  private asked = new Map<string, number>();
  want(song: string, rev: number): void {
    if (Date.now() - (this.asked.get(song) ?? 0) < 5000) return;
    this.asked.set(song, Date.now());
    this.talk?.say({ k: 'want', song, rev });
  }

  // ---- for everyone ----
  say(w: BandSay): BandWord | undefined {
    return this.me?.guest ? undefined : this.talk?.say(w);
  }
  private iLed = false;
  leading(): boolean {
    const l = this.lead_();
    return !!l && l.device === this.device;
  }
  lead_() {
    return (this.now.live.from === 'service' ? this.now.led : this.now.live)?.lead;
  }
  lead(plan: string): void {
    const l = this.now.led ?? (this.now.live.from === 'lead' ? this.now.live : undefined);
    this.say({ k: 'lead', plan, run: l?.plan === plan && l.run ? l.run : newId() });
    this.iLed = true;
    this.bump();
  }
  /** The end of it: what was tried is kept, to be decided on (REH-3, LEAD-3). */
  stopLeading(): void {
    const l = this.now.led ?? this.now.live;
    if (!l.run || !l.plan) return;
    const p = this.plans.find((x) => x.id === l.plan);
    if (p && l.changed) {
      const now = p.items.map((it) =>
        it.kind === 'presentation' && l.changed![it.id] ? withSaid(it, l.changed![it.id]!) : it,
      );
      const tried = triedOf({ items: p.items as never }, { items: now as never }, (id) => this.songs.get(id));
      if (tried.length)
        void api(BAND_ROUTES.records, {
          method: 'POST',
          json: { plan: p.id, record: { rehearsal: true, played: [], tried } },
        }).catch(() => {});
    }
    this.iLed = false;
    this.say({ k: 'stop', run: l.run });
  }
  /** Where the band is now, said by whoever leads. */
  go(item: string, at: number, section?: string): void {
    const l = this.now.led ?? this.now.live;
    if (!l.run || l.lead?.device !== this.device) return;
    this.say({ k: 'go', run: l.run, item, at, ...(section ? { section } : {}) });
  }

  /**
   * A change for everyone (LIVE-1 to LIVE-3, ALL-13): into the running service or what somebody leads, else into the plan.
   */
  change(plan: string, song: PlannedSong, change: BandSaid, undone = false): void {
    if (this.me?.guest) return;
    const p = this.planOf(plan);
    const it = p && this.itemsOf(p).find((x) => x.id === song.item);
    if (it?.kind !== 'presentation') return;
    const was = wasOf(it as SongItem, change);
    const run = this.runOf(plan);
    if (run)
      this.say({
        k: 'change',
        run: run.run ?? plan,
        item: song.item,
        change: change as never,
        was: was as never,
      });
    else {
      this.later = [...this.later, { plan, id: newId(), change: { ...change, item: song.item } }];
      void this.keep().catch(() => {});
      void this.sync();
    }
    this.look();
    this.tell(
      undone ? `${song.title}: as it was.` : `${saidText(song, change)}, for everyone.`,
      undone ? undefined : { label: backText(was, song), run: () => this.change(plan, song, was, true) },
    );
  }
  private tellChange(w: Extract<BandWord, { k: 'change' }>): void {
    const { live } = this.now;
    const plan = live.run === w.run ? live.plan : w.run;
    const p = plan ? this.planOf(plan) : undefined;
    const song = p && this.songsOf(p).find((s) => s.item === w.item);
    if (!song || !plan) return;
    this.tell(
      `${w.by}: ${saidText(song, w.change)}`,
      w.was ? { label: backText(w.was, song), run: () => this.change(plan, song, w.was!, true) } : undefined,
    );
  }

  private hush?: ReturnType<typeof setTimeout>;
  tell(text: string, undo?: Notice['undo'], tone?: 'bad'): void {
    const id = newId();
    this.notice = { id, text, ...(undo ? { undo } : {}), ...(tone ? { tone } : {}) };
    clearTimeout(this.hush);
    this.hush = setTimeout(() => this.quiet(id), undo ? 12_000 : 6000);
    this.bump();
  }
  quiet(id?: string): void {
    if (!id || this.notice?.id === id) this.notice = undefined;
    this.bump();
  }
}

type Kept = {
  at: number;
  me?: BandWhoAmI;
  plans: BandPlan[];
  docs: BandDoc[];
  outbox: BandPut[];
  later?: PlanChange[];
  played: BandBundle['played'];
};

export const band = new Band();
/** Draws again whenever anything here is different. */
export function useBand(): Band {
  useSyncExternalStore(band.subscribe, band.version);
  return band;
}
export type { Step };
