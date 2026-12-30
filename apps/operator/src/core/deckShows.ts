import type { FileStore, JsonStore } from '@ordo/cache';
import {
  type Cue,
  LOOP_DEFAULT_MS,
  type LiveState,
  type Playlist,
  type Presentation,
  type ResolvedPlaylist,
} from '@ordo/domain';
import { checkInvariants, isLiveStateShape, reduce } from '@ordo/live-state';
import type { LibraryData } from '../lib/libraryData.ts';
import type { LiveCore } from '../lib/liveCore.ts';
import { SHOW_PLAYLIST_PREFIX } from '../lib/show.ts';
import { withTimeout } from '../lib/withTimeout.ts';
import { fileNames, ownCacheFiles } from './localResolve.ts';
import type { Post, Toast } from './parts.ts';
import { RESUME_HELD_MS } from './savedCore.ts';
import { SHOW_DECK_KEY, SHOW_STATE_KEY } from './storeKeys.ts';

/*
 * A show in Decks (design/31): one deck as a service of its own, started, updated and kept on this computer. The live core
 * runs it as it runs any service.
 */

export type DeckShowsDeps = {
  role(): 'operate' | 'edit';
  core(): LiveCore;
  data(): LibraryData;
  /** A service from this computer's library, or of `given`, with `shown` in place of the library's own deck. */
  resolveLocal(playlistId: string, given: Playlist, shown: Presentation): ResolvedPlaylist;
  files(): Pick<FileStore, 'has'>;
  store(): Pick<JsonStore, 'get' | 'set'>;
  /** A key of the store, for this person and room. */
  key(k: string): string;
  now(): number;
  hubNow(): number;
  /** Hub time for the next GO. */
  at(): number;
  post: Post;
  toast: Toast;
};

export class DeckShows {
  /** The deck that was stored with the show: it is written once. */
  private showDeck?: ResolvedPlaylist;
  private d: DeckShowsDeps;

  constructor(d: DeckShowsDeps) {
    this.d = d;
  }

  /**
   * Present one deck from this computer (design/31): a service of one item, resolved from this computer's copy of
   * the library. Nothing about it is sent to the hub. Only an editor core does it: an operator's core follows the
   * venue's service. `draft`: the deck with changes the hub has not got, while it is away.
   */
  start(presentationId: string, slideId?: string, repeat = false, draft?: Presentation): void {
    if (this.d.role() !== 'edit') return;
    const deck = draft ?? this.d.data().presentations.find((p) => p.id === presentationId);
    if (!deck) {
      this.d.toast('This presentation is not on this computer yet. Try again in a moment.', 'warn');
      return;
    }
    try {
      if (!this.d.core().startShow(this.resolveShow(deck, repeat), this.d.at(), slideId))
        this.d.toast('A show is already running on this computer.', 'warn');
    } catch (e) {
      this.d.toast(`Could not present “${deck.title}”: ${(e as Error).message}`, 'error');
    }
  }

  /** The show that is up takes its deck as this computer's copy of the library has it now (design/31 W7). */
  update(presentationId: string): void {
    if (this.d.role() !== 'edit') return;
    const deck = this.d.data().presentations.find((p) => p.id === presentationId);
    if (!deck || !this.d.core().view.resolved?.presentations[presentationId]) {
      this.d.toast(
        'The show could not be updated: this deck is not here any more. The show goes on.',
        'warn',
      );
      return;
    }
    try {
      const repeat = this.d.core().view.resolved?.playlist.items[0]?.kind === 'loop';
      this.d.core().updateShow(this.resolveShow(deck, repeat), this.d.at());
    } catch (e) {
      this.d.toast(`The show could not be updated, and goes on as it was: ${(e as Error).message}`, 'error');
    }
  }

  /** What a show of this deck would lack on this computer, by name: asked before it starts without the hub. */
  async lacks(deckId: string, draft?: Presentation): Promise<void> {
    const lacks = new Set<string>();
    try {
      const deck = draft ?? this.d.data().presentations.find((p) => p.id === deckId);
      const resolved = deck && this.resolveShow(deck, false);
      const names = resolved && fileNames(resolved);
      for (const f of resolved ? ownCacheFiles(resolved) : [])
        if (
          !(await this.d
            .files()
            .has(f.hash)
            .catch(() => false))
        )
          lacks.add(names!.get(f.hash) ?? f.hash.slice(0, 12));
    } catch {
      /* the show itself says why it cannot start */
    }
    this.d.post({ t: 'ui', e: { k: 'showLacks', deckId, lacks: [...lacks] } });
  }

  /** Looks one Next ahead, here because the page does not hold the reducer; nothing of the show changes. */
  afterNext(ask: number): void {
    const was = this.d.core().view;
    const then = reduce(was, { k: 'next', at: this.d.hubNow() });
    const changed: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(was), ...Object.keys(then)]) as Set<keyof LiveState>)
      if (then[k] !== was[k]) changed[k] = then[k];
    this.d.post({ t: 'ui', e: { k: 'afterNext', ask, changed: changed as Partial<LiveState> } });
  }

  /** One deck as a service of one item: the deck, or with `repeat` a loop around it. */
  resolveShow(deck: Presentation, repeat: boolean): ResolvedPlaylist {
    const id = `${SHOW_PLAYLIST_PREFIX}${deck.id}`;
    return this.d.resolveLocal(
      id,
      {
        id,
        rev: 1,
        name: deck.title,
        // A show plays the clicks within its slides (design/36).
        items: [
          repeat
            ? {
                id: 'deck',
                kind: 'loop',
                defaultSlideMs: LOOP_DEFAULT_MS,
                entries: [{ id: 'deck-1', kind: 'presentation', presentationId: deck.id }],
              }
            : { id: 'deck', kind: 'presentation', presentationId: deck.id, clicks: true },
        ],
      },
      deck,
    );
  }

  /** Keep a show on this computer, so a core that restarts, or a page that reloads, goes on with it. */
  save(): void {
    if (!this.d.core()?.show) {
      if (!this.showDeck) return;
      this.showDeck = undefined;
      void this.d
        .store()
        .set(this.d.key(SHOW_STATE_KEY), null)
        .catch(() => undefined);
      void this.d
        .store()
        .set(this.d.key(SHOW_DECK_KEY), null)
        .catch(() => undefined);
      return;
    }
    const { resolved, cues, ...state } = this.d.core().view;
    if (!resolved) return;
    if (resolved !== this.showDeck) {
      this.showDeck = resolved;
      void this.d
        .store()
        .set(this.d.key(SHOW_DECK_KEY), { resolved, cues })
        .catch(() => undefined);
    }
    void this.d
      .store()
      .set(this.d.key(SHOW_STATE_KEY), { state, at: this.d.now() })
      .catch(() => undefined);
  }

  async load(): Promise<LiveState | undefined> {
    try {
      const got = await withTimeout(
        Promise.all([
          this.d.store().get<{ state: LiveState; at: number }>(this.d.key(SHOW_STATE_KEY)),
          this.d.store().get<{ resolved: ResolvedPlaylist; cues: Cue[] }>(this.d.key(SHOW_DECK_KEY)),
        ]),
        3000,
      );
      const [s, d] = got ?? [];
      if (!s || !d || this.d.now() - s.at > RESUME_HELD_MS) return undefined;
      const state = { ...s.state, resolved: d.resolved, cues: d.cues };
      if (!isLiveStateShape(state) || checkInvariants(state).length || state.mode !== 'live')
        return undefined;
      this.showDeck = d.resolved;
      return state;
    } catch {
      return undefined;
    }
  }
}
