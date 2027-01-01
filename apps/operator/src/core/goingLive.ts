import { api, type HubConnection } from '@ordo/client';
import {
  type LiveCommand,
  type Media,
  partOf,
  referencedMediaIds,
  slideOnlyMedia,
  type Take,
} from '@ordo/domain';
import { LIVE_PREPARE_PATH, type LivePrepareRes } from '@ordo/protocol';
import type { LibraryData } from '../lib/libraryData.ts';
import { GO_LIVE_LOST_MS, type LiveCore } from '../lib/liveCore.ts';
import type { Log, Post } from './parts.ts';
import type { GoLivePrepare } from './protocol.ts';
import { isSave, type Waiting } from './waiting.ts';

/*
 * Go live on the hub (design/29 M8), and what the running service takes from the library: what is asked of the hub before
 * the command is sent. Only one Go live is prepared at a time; its token tells an older one that it is over.
 */

/** While a service is live, a Go live still being prepared after this offers the saved copy (W41). */
export const SAVED_COPY_OFFER_MS = 5000;
/** A prepare the hub still reports after this is not waited for: the goLive is sent (the hub prepares it). */
const PREPARE_GIVE_UP_MS = 45_000;
/** At most one prepare question this often. */
const PREPARE_POLL_MIN_MS = 150;
/** What was asked to go on the screens at once (`Take.aside`) is not shown when it comes later than this. */
const TAKE_SHOW_MS = 15_000;
/** How often what the service waits for is looked at, and how long a file that is not in the library yet is waited for. */
const TAKE_LOOK_MS = 250;
const TAKE_UNKNOWN_MS = 5000;

/** How long ago a copy was saved, as W41's button says it ("3 days ago"; librarylink.ts `ago` on the hub). */
export function savedCopyAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export type GoingLiveDeps = {
  hub(): Pick<HubConnection, 'connected' | 'clock'>;
  core(): Pick<LiveCore, 'view' | 'authority'>;
  data(): LibraryData;
  /** What waits for the hub, and how it gets there. */
  waiting(): readonly Waiting[];
  sendHome(): Promise<void>;
  submit(cmd: LiveCommand, aid: string): void;
  /** The service goes on without what it was to take. */
  notTaken(reason: string): void;
  /** `name` is not ready; the service takes it once it is. */
  takenLater(name: string): void;
  post: Post;
  log: Log;
};

export class GoingLive {
  /** The Go live being prepared on the hub (design/29 M8); a newer Go live or End service replaces it. */
  private prep?: { playlistId: string; token: number; since: number; title: string; saved: boolean };
  private token = 0;
  private d: GoingLiveDeps;

  constructor(d: GoingLiveDeps) {
    this.d = d;
  }

  dispose(): void {
    this.token++;
  }

  /** Somebody took the saved copy that was offered (W41). */
  takeSaved(playlistId: string): void {
    if (this.prep?.playlistId === playlistId) this.prep.saved = true;
  }

  /**
   * Go live: the hub first prepares the playlist beside the running service (POST /live/prepare, fetched and
   * checked off the GO path), while GO, Next and Clear keep applying to the running service; W41's toast shows
   * the progress, and the goLive is sent once the hub reports it ready (or failed: its refusal reaches the
   * Go live dialog as before). No hub connection, or a hub without the route: the goLive is sent at once.
   */
  async goLive(playlistId: string, aid: string, replaces?: string): Promise<void> {
    const token = ++this.token;
    const send = () => {
      if (token !== this.token) return;
      this.endPrep();
      this.d.submit({ k: 'goLive', playlistId, ...(replaces ? { replaces } : {}) }, aid);
    };
    // The connection may go while the hub prepares: sent then it would be refused, and most losses last half a second.
    const sendOnceBack = async () => {
      const until = Date.now() + GO_LIVE_LOST_MS;
      while (!this.d.hub().connected && token === this.token && Date.now() < until)
        await new Promise((r) => setTimeout(r, 100));
      send();
    };
    if (!this.d.hub().connected) return send();
    // The hub runs what it has: what was changed here goes there first.
    if (this.d.waiting().some((w) => isSave(w) && w.state === 'waiting')) await this.d.sendHome();
    if (token !== this.token) return;
    const prep = {
      playlistId,
      token,
      since: Date.now(),
      title: this.d.data().playlists.find((p) => p.id === playlistId)?.name ?? 'the playlist',
      saved: false,
    };
    this.prep = prep;
    let seen: number | undefined;
    for (;;) {
      const asked = Date.now();
      let r: LivePrepareRes;
      try {
        r = await api<LivePrepareRes>(LIVE_PREPARE_PATH, {
          method: 'POST',
          json: {
            playlistId,
            ...(seen !== undefined ? { seen } : {}),
            ...(prep.saved ? { saved: true } : {}),
          },
        });
      } catch (e) {
        if (token === this.token) this.d.log('warn', `Go live: the hub did not prepare it (${String(e)})`);
        return sendOnceBack();
      }
      if (token !== this.token) return;
      if (r.state !== 'preparing' || Date.now() - prep.since > PREPARE_GIVE_UP_MS) return sendOnceBack();
      seen = r.pct;
      const live = this.d.core().view.mode === 'live';
      const offer =
        live && !prep.saved && r.savedAt !== undefined && Date.now() - prep.since >= SAVED_COPY_OFFER_MS;
      const p: GoLivePrepare = {
        playlistId,
        title: prep.title,
        pct: Math.max(0, Math.min(100, Math.round(r.pct))),
        live,
        ...(offer && r.savedAt !== undefined
          ? { savedAgo: savedCopyAgo(this.d.hub().clock.now() - r.savedAt) }
          : {}),
      };
      this.d.post({ t: 'ui', e: { k: 'goLivePrepare', p } });
      // The hub holds each answer until the progress moves (LIVE_PREPARE_WAIT_MS); one that answers at once
      // (an older or busy hub) is not asked again in a tight loop.
      const gap = PREPARE_POLL_MIN_MS - (Date.now() - asked);
      if (gap > 0) await new Promise((r) => setTimeout(r, gap));
    }
  }

  /**
   * Something new in the running service (`withTaken`). The hub takes it from its library, so what was made here goes there
   * first; what was to go on the screens at once does not when that took long. What the hub is still preparing (a
   * countdown's picture, a video) is waited for: without it the hub would refuse the whole item.
   */
  async take(take: Take, aid: string): Promise<void> {
    const playlistId = this.d.core().view.resolved?.playlist.id;
    if (!playlistId) return;
    const asked = Date.now();
    if (this.d.core().authority === 'hub' && this.d.waiting().some((w) => isSave(w) && w.state === 'waiting'))
      await this.d.sendHome();
    if (take.aside && Date.now() - asked > TAKE_SHOW_MS)
      return this.d.notTaken('the hub took too long to get it. Try again.');
    const waited = !take.aside && (await this.prepared(playlistId, take));
    if (waited === 'gone') return;
    this.d.submit({ k: 'goLive', playlistId, take: this.placed(playlistId, take, !!waited) }, aid);
  }

  /**
   * Waits until every file that `take` needs is ready or has failed. False: nothing had to be waited for. 'gone': the
   * service ended, or the item was taken out of the playlist again.
   */
  private async prepared(playlistId: string, take: Take): Promise<boolean | 'gone'> {
    const since = Date.now();
    const saved = () => this.d.data().playlists.find((p) => p.id === playlistId)?.items;
    const ids = (take.items ?? []).map((x) => x.item.id);
    const had = new Set(saved()?.map((it) => it.id));
    let waited = false;
    let told = false;
    for (;;) {
      const { mode, resolved } = this.d.core().view;
      if (mode !== 'live' || resolved?.playlist.id !== playlistId) return waited ? 'gone' : false;
      const now = saved();
      if (now && ids.some((id) => had.has(id) && !now.some((it) => it.id === id))) return 'gone';
      const waits = this.unready(resolved.playlist, take, Date.now() - since < TAKE_UNKNOWN_MS);
      if (!waits) return waited;
      if (waits.media && !told) {
        told = true;
        this.d.takenLater(waits.media.name);
      }
      waited = true;
      await new Promise((r) => setTimeout(r, TAKE_LOOK_MS));
    }
  }

  /** The first file that the hub would refuse `take` for and that may still become ready. */
  private unready(
    running: Parameters<typeof partOf>[0],
    take: Take,
    unknown: boolean,
  ): { media?: Media } | undefined {
    const d = this.d.data();
    const part = partOf(running, take);
    // A loop goes on without a file that is not ready (design/37 §4).
    const items = part.items.map((it) =>
      it.kind === 'loop' ? { ...it, entries: it.entries.filter((e) => e.kind !== 'media') } : it,
    );
    const playlist = { ...part, items };
    const decks = Object.fromEntries(d.presentations.map((p) => [p.id, p]));
    const optional = slideOnlyMedia(playlist, decks);
    const media = new Map(d.media.map((m) => [m.id, m]));
    for (const id of referencedMediaIds(playlist, decks)) {
      if (optional.has(id)) continue;
      const m = media.get(id);
      if (m ? m.state !== 'ready' && m.state !== 'failed' : unknown) return { ...(m ? { media: m } : {}) };
    }
    return undefined;
  }

  /**
   * `take` with its places as the saved playlist has them now, when it `waited` or the item it comes after is not in the
   * service (yet).
   */
  private placed(playlistId: string, take: Take, waited: boolean): Take {
    const saved = this.d.data().playlists.find((p) => p.id === playlistId)?.items ?? [];
    const there = new Set(this.d.core().view.resolved?.playlist.items.map((it) => it.id));
    const items = take.items?.map((x) => {
      const at = saved.findIndex((it) => it.id === x.item.id);
      const keep = at < 0 || (!waited && (x.after === undefined || there.has(x.after)));
      const before = keep ? x.after : saved.slice(0, at).findLast((it) => there.has(it.id))?.id;
      there.add(x.item.id);
      return { item: x.item, ...(before === undefined ? {} : { after: before }) };
    });
    return items ? { ...take, items } : take;
  }

  /** Forget the Go live being prepared (sent, given up, or End service pressed): W41's toast closes. */
  endPrep(): void {
    if (this.prep) {
      this.prep = undefined;
      this.token++;
    }
    this.d.post({ t: 'ui', e: { k: 'goLivePrepare' } });
  }
}
