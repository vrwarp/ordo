import { demoWithoutHub, type HubConnection } from '@ordo/client';
import type { FileStore } from '@ordo/cache';
import { liveFixesOf, newId, type ResolvedPlaylist } from '@ordo/domain';
import { settleTextEdits } from '@ordo/live-state';
import type { LibraryData } from '../lib/libraryData.ts';
import type { EndedHere, LiveCore, Taken } from '../lib/liveCore.ts';
import { itemTitle } from '../lib/playlistItems.ts';
import type { LibraryStore } from './libraryStore.ts';
import { ownCacheFiles } from './localResolve.ts';
import type { Log, Toast } from './parts.ts';
import type { LibOp, WeekendAnswer } from './protocol.ts';
import { sessionsToCome } from './ready.ts';
import type { CoreSnapshot } from './savedCore.ts';
import { sendWaiting } from './sendHome.ts';
import { WAITING_KEY } from './storeKeys.ts';
import {
  addedFixes,
  addedSave,
  isSave,
  type Kept,
  listOf,
  oldFixes,
  openSave,
  type RecordChange,
  type SavedHere,
  type Waiting,
  WaitingList,
  withWaiting,
} from './waiting.ts';

/*
 * What was changed on this computer and waits for the hub (design/42): the list of it, the library with it on top, what
 * goes on the list (a save, the fixes of a service that ended here, another laptop's file), and when it is sent. The list
 * itself is `waiting.ts`, the sending `sendHome.ts`.
 */

/** What waits for the hub and did not get there is sent again. */
const SEND_AGAIN_MS = 15_000;

export type ChangesHereDeps = {
  store: Kept;
  lib: LibraryStore;
  role(): 'operate' | 'edit';
  room(): string | undefined;
  hub(): Pick<HubConnection, 'connected'>;
  hubRefused(): boolean;
  core(): Pick<LiveCore, 'authority'>;
  /** A service runs, here or on the hub. */
  runsLive(): boolean;
  files(): FileStore;
  /** Throws when the playlist cannot go live from here. */
  resolveLocal(playlistId: string): ResolvedPlaylist;
  now: () => number;
  log: Log;
  toast: Toast;
  onChange(): void;
  /** Files came to this computer. */
  onFiles(): void;
};

export class ChangesHere {
  readonly waiting: WaitingList;
  private merged?: { of: LibraryData; list: readonly Waiting[]; out: LibraryData };
  private saidFailed = false;
  /** A service of this computer that nobody ended, from another day (`RESUME_HELD_MS`). */
  leftRunning?: CoreSnapshot;
  private sending?: Promise<void>;
  private sendAgain?: ReturnType<typeof setTimeout>;
  private d: ChangesHereDeps;

  constructor(d: ChangesHereDeps) {
    this.d = d;
    this.waiting = new WaitingList(d.store, WAITING_KEY, () => this.onWaiting(), d.now);
  }

  dispose(): void {
    clearTimeout(this.sendAgain);
    this.waiting.dispose();
  }

  /** The hub has heard that a service of it ended here. */
  onEndedThere(service: string): void {
    void this.waiting.update((l) =>
      l.map((w) =>
        w.kind === 'ended' && w.service === service ? { ...w, state: 'confirmed', at: this.d.now() } : w,
      ),
    );
  }

  /** What an older Booth kept in the browser (`services/serviceFixes.ts`). */
  addOldFixes(raw: unknown): void {
    for (const f of oldFixes(raw))
      void this.waiting.update((l, id) => addedFixes(l, f, this.titleOf, this.d.now(), id));
    void this.sendHome();
  }

  /** The library as it is here: the hub's copy with what waits for the hub on top. */
  get data(): LibraryData {
    const { list } = this.waiting;
    const m = this.merged;
    if (m?.of === this.d.lib.data && m.list === list) return m.out;
    const out = withWaiting(this.d.lib.data, list);
    this.merged = { of: this.d.lib.data, list, out };
    return out;
  }

  private readonly titleOf = (kind: 'deck' | 'playlist', id: string): string =>
    (kind === 'deck'
      ? this.d.lib.data.presentations.find((p) => p.id === id)?.title
      : this.d.lib.data.playlists.find((p) => p.id === id)?.name) ?? '';

  private onWaiting(): void {
    if (this.waiting.failed && !this.saidFailed) {
      this.saidFailed = true;
      this.d.log('error', 'what waits for the hub could not be written to this computer');
      this.d.toast(
        'Changes made here can’t be kept on this computer: its storage is full or blocked. Keep Booth open until the hub is back.',
        'error',
      );
    }
    if (!this.waiting.failed) this.saidFailed = false;
    this.d.onChange();
  }

  /** The hub is there and its state is followed, so that service is over: what was changed in it is kept all the same. */
  endLeftRunning(): void {
    const s = this.leftRunning;
    this.leftRunning = undefined;
    if (!s?.state.resolved || this.d.core().authority !== 'hub') return;
    this.onEndedHere({
      snap: settleTextEdits(s.state, true).resolved ?? s.state.resolved,
      rehearsal: !!s.state.rehearsal,
      began: s.began ?? { was: {} },
      ...(s.taken ? { taken: s.taken } : {}),
    });
    this.d.toast(
      `“${s.state.resolved.playlist.name}” was never ended on this computer. It is over now, and what was changed in it is kept.`,
      'info',
    );
  }

  /** Saved here while the hub is away: it counts at once, and waits for the hub. */
  keepHere(saves: readonly SavedHere[]): Promise<void> {
    const at = this.d.now();
    const hubs = (s: SavedHere) =>
      (this.d.lib.data[listOf(s.what)] as SavedHere['entity'][]).find((x) => x.id === s.entity.id);
    const done = this.waiting.update((l, id) =>
      saves.reduce<readonly Waiting[]>((list, s) => addedSave(list, s, hubs(s), at, id), l),
    );
    void done.then(() => this.sendHome());
    return done;
  }

  /** Every session to come with its files, and all that waits for the hub, in one file (step 6). */
  async packWeekend(): Promise<WeekendAnswer> {
    const { packWeekend, hashesIn } = await import('./weekendFile.ts');
    const want = new Set<string>();
    const sessions: string[] = [];
    for (const p of sessionsToCome(this.data.playlists, this.d.now())) {
      try {
        for (const f of ownCacheFiles(this.d.resolveLocal(p.id))) want.add(f.hash);
        sessions.push(p.name);
      } catch {
        /* it cannot go live from here, and not from the other */
      }
    }
    const waiting = this.waiting.list.filter((w) => w.state !== 'confirmed');
    for (const w of waiting) if (isSave(w)) for (const h of hashesIn(w.entity)) want.add(h);
    const files = new Map<string, Blob>();
    let missing = 0;
    for (const h of want) {
      const b = await this.d.files().get(h);
      if (b) files.set(h, b);
      else missing++;
    }
    const file = await packWeekend({ at: this.d.now(), sessions, library: this.d.lib.data, waiting, files });
    const ids = new Set(waiting.map((w) => w.id));
    await this.waiting.update((l) => l.map((w) => (isSave(w) && ids.has(w.id) ? { ...w, out: true } : w)));
    return { file, sessions, missing };
  }

  /** What another laptop saved: all of it is checked, then its files are kept, and only then does the library change. */
  async openWeekend(file: Blob): Promise<WeekendAnswer> {
    if (this.d.runsLive()) return { error: 'A service is running. End it first.' };
    const { openWeekend, newerIn, joinedWaiting } = await import('./weekendFile.ts');
    const w = await openWeekend(file);
    for (const [hash, b] of w.files) if (!(await this.d.files().has(hash))) await this.d.files().put(hash, b);
    if (this.d.runsLive()) return { error: 'A service is running. End it first.' };
    for (const { key, entity } of newerIn(this.d.lib.data, w.library))
      this.d.lib.applyOp({ k: 'upsert', key, entity } as LibOp);
    const waiting = w.waiting.map((x) => (isSave(x) ? { ...x, out: true } : x));
    await this.waiting.update((l) =>
      joinedWaiting(l, waiting, (a, b) => JSON.stringify(a.entity) === JSON.stringify(b.entity)),
    );
    if (this.waiting.failed)
      return { error: 'This computer could not keep the changes: its storage is full or switched off.' };
    this.d.onFiles();
    void this.sendHome();
    return { sessions: w.sessions };
  }

  /**
   * The page writes what it has saved into the library. What was saved here is not the hub's: it is in the waiting changes,
   * which go on top. What was deleted has nothing left to wait for.
   */
  keptHere(op: LibOp): boolean {
    if (op.k === 'settings') return false;
    const what = (['presentation', 'playlist', 'media', 'font'] as const).find((w) => listOf(w) === op.key);
    if (!what) return false;
    if (op.k === 'upsert') return !!openSave(this.waiting.list, what, op.entity.id);
    const { id } = op;
    if (openSave(this.waiting.list, what, id))
      void this.waiting.update((l) =>
        l.filter(
          (w) =>
            !isSave(w) ||
            !((w.what === what && w.entity.id === id) || (w.what === 'font' && w.entity.scope === id)),
        ),
      );
    return false;
  }

  endedWaiting(): Taken[] {
    return this.waiting.list.flatMap((w) =>
      w.kind === 'ended' && w.state === 'waiting' && w.room === this.d.room()
        ? [{ service: w.service, seq: w.seq }]
        : [],
    );
  }

  /** A service ended here: what was fixed in it counts at once, and waits for the hub with the end of it. */
  onEndedHere({ snap, rehearsal, began, taken }: EndedHere): void {
    if (this.d.role() !== 'operate') return;
    const { data } = this;
    const at = <T extends { id: string; rev: number }>(list: readonly T[], id: string, rev: number) =>
      list.find((x) => x.id === id && x.rev === rev);
    const service = taken?.service ?? began.id;
    const fixes = liveFixesOf(snap, {
      playlist: at(data.playlists, snap.playlist.id, snap.playlist.rev),
      deck: (id) => at(data.presentations, id, snap.presentations[id]?.rev ?? -1),
      rehearsal: !!rehearsal,
    });
    const full = fixes && {
      ...fixes,
      ...(service ? { service } : {}),
      ...(fixes.playlist
        ? { playlist: { ...fixes.playlist, ...(began.items ? { was: [began.items] } : {}) } }
        : {}),
      decks: fixes.decks.map((d) => ({
        ...d,
        texts: d.texts.map((t) => {
          const was = began.was[`${d.id} ${t.slideId} ${t.objectId}`];
          return was ? { ...t, was } : t;
        }),
      })),
    };
    const now = this.d.now();
    const room = this.d.room() ? { room: this.d.room() } : {};
    const record: RecordChange[] = service
      ? [
          {
            id: newId(),
            at: now,
            state: 'waiting',
            kind: 'record',
            title: snap.playlist.name,
            ...room,
            record: { id: service, startedAt: began.at ?? now, endedAt: now, copy: snap },
          },
        ]
      : [];
    if (!full && !taken && !service) return;
    void this.waiting.update((l, id) => {
      const next = [...(full ? addedFixes(l, full, this.titleOf, now, id) : l), ...record];
      return taken
        ? [
            ...next,
            {
              id: id(),
              at: now,
              state: 'waiting',
              kind: 'ended',
              title: snap.playlist.name,
              ...room,
              ...taken,
            },
          ]
        : next;
    });
    void this.sendHome();
  }

  /** Hand over what waits, while no service runs here (`sendHome.ts`). */
  sendHome(): Promise<void> {
    if (this.d.role() !== 'operate' || !this.d.core()) return Promise.resolve();
    this.sending ??= sendWaiting({
      list: this.waiting,
      may: () =>
        (this.d.hub().connected &&
          !this.d.hubRefused() &&
          !(this.d.core().authority === 'fallback' && this.d.runsLive())) ||
        demoWithoutHub(),
      now: this.d.now,
      log: (level, text) => this.d.log(level, text),
      toast: (text, kind) => this.d.toast(text, kind),
      file: (hash) => this.d.files().get(hash),
      row: (it) =>
        itemTitle(it, {
          presentation: (id) => this.data.presentations.find((p) => p.id === id),
          media: (id) => this.data.media.find((m) => m.id === id),
        }),
      took: ({ what, entity }) => this.d.lib.applyOp({ k: 'upsert', key: listOf(what), entity }),
    }).finally(() => {
      this.sending = undefined;
      // Cut off, or added meanwhile: once more in a while. (When the hub comes back it is asked anyway.)
      clearTimeout(this.sendAgain);
      if (
        this.d.hub().connected &&
        this.waiting.list.some((w) => w.kind !== 'ended' && w.state === 'waiting')
      )
        this.sendAgain = setTimeout(() => void this.sendHome(), SEND_AGAIN_MS);
    });
    return this.sending;
  }

  /** The hub left it out, and somebody has looked at both: `ours` goes over what is there, `theirs` stays. */
  async decideWaiting(which: string, choice: 'ours' | 'theirs', key?: string): Promise<void> {
    const save = this.waiting.list.find((w) => w.id === which);
    if (save && isSave(save)) {
      const { decided } = await import('./decide.ts');
      const hubs = (this.d.lib.data[listOf(save.what)] as { id: string }[]).find(
        (x) => x.id === save.entity.id,
      );
      await this.waiting.update((l, id) => decided(l, which, choice, key, hubs, this.d.now(), id));
      void this.sendHome();
      return;
    }
    void this.waiting.update((l, id) =>
      l.flatMap((w): Waiting[] => {
        if (w.id !== which || w.state !== 'left-out') return [w];
        const done: Waiting = { ...w, state: 'confirmed', at: this.d.now() };
        if (choice === 'theirs' || w.kind !== 'fixes') return [{ ...done, let: true }];
        const decks = (w.left ?? []).flatMap((d) =>
          d.why === 'changed' && d.rev !== undefined && d.texts.length
            ? [
                {
                  id: d.deckId,
                  rev: d.rev,
                  texts: d.texts.map(({ ours, theirs, ...t }) => ({ ...t, text: ours, was: [theirs] })),
                },
              ]
            : [],
        );
        return decks.length
          ? [
              done,
              {
                id: id(),
                at: this.d.now(),
                state: 'waiting',
                kind: 'fixes',
                title: w.title,
                fixes: { decks },
              },
            ]
          : [done];
      }),
    );
    void this.sendHome();
  }
}
