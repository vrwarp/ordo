import { api, ApiFailure } from '@ordo/client';
import type { Presentation } from '@ordo/domain';
import type { Controller } from './controller.ts';
import {
  markedPair,
  presentOnPairHost,
  setPairAway,
  setPairConnected,
  setSoundBlocked,
  type ShowAction,
  type ShowTv,
  typeNumber,
} from './show.ts';

const PAIR_ACTIONS = new Set<string>([
  'next',
  'prev',
  'firstSlide',
  'lastSlide',
  'mediaPlayPause',
  'toggleBlankText',
  'toggleBlack',
]);

/**
 * A request over a connection that is gone may get no answer for minutes, also once there is a network again: it is given
 * up after this long. The whole deck may take longer than one step of it.
 */
const SEND_MS = 5000;
const SEND_STATE_MS = 30_000;
/** The hub answers a poll within 25 s. */
const POLL_MS = 35_000;
/** The room computer says how it is every second. Counted in looks, not by the clock: a phone that slept heard nothing either. */
const LOOK_MS = 1000;
const QUIET_LOOKS = 6;
/** It loads its player first. */
const FIRST_LOOKS = 20;
const END_TRIES = 20;

type ActivePairShow = {
  pairId: string;
  outputId: string;
  port: MessagePort;
  abort: AbortController;
  look?: ReturnType<typeof setInterval>;
  closed: boolean;
  connected: boolean;
};

let active: ActivePairShow | undefined;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isGone = (e: unknown) => e instanceof ApiFailure && e.status === 404;

/** A request that ends when it takes too long, or with the show. */
async function ask<T>(
  path: string,
  init: RequestInit & { json?: unknown },
  ms: number,
  end?: AbortSignal,
  hold?: (give: () => void) => void,
): Promise<T> {
  const stop = new AbortController();
  const give = () => stop.abort();
  const late = setTimeout(give, ms);
  end?.addEventListener('abort', give);
  hold?.(give);
  try {
    return await api<T>(path, { ...init, signal: stop.signal });
  } finally {
    clearTimeout(late);
    end?.removeEventListener('abort', give);
  }
}

/** The room's screen is to go back to the code page, also when the network is away at the end of the show. */
async function revokePair(pairId: string): Promise<void> {
  for (let i = 0; i < END_TRIES; i++) {
    try {
      return await ask(`/pair/${encodeURIComponent(pairId)}`, { method: 'DELETE' }, SEND_MS);
    } catch (e) {
      if (e instanceof ApiFailure && e.status >= 400 && e.status < 500 && e.status !== 429) return;
      await pause(3000);
    }
  }
}

function cleanup(ctl: Controller, revoke: boolean): void {
  const cur = active;
  if (!cur) return;
  active = undefined;
  cur.closed = true;
  cur.connected = false;
  clearInterval(cur.look);
  cur.abort.abort();
  cur.port.onmessage = null;
  cur.port.close();
  ctl.core.detachPort(cur.outputId);
  if (revoke) void revokePair(cur.pairId);
}

function handlePairKey(ctl: Controller, msg: { action?: unknown; key?: unknown }): void {
  const action = typeof msg.action === 'string' ? msg.action : undefined;
  const key = typeof msg.key === 'string' ? msg.key : undefined;
  if (action === 'digit' && key) {
    typeNumber(ctl, key);
    return;
  }
  if (action === 'next' && key === 'Enter' && typeNumber(ctl, 'Enter')) return;
  if (action === 'soundBlocked' || action === 'soundHeard') {
    setSoundBlocked(action === 'soundBlocked');
    return;
  }
  if (action && PAIR_ACTIONS.has(action)) {
    ctl.dispatch({ id: action as ShowAction }, 'keyboard');
  }
}

/**
 * Present a deck on a paired room computer as a full live output screen.
 * Bridges the operator core's fallback bus (`attachPort`) through the hub's pair relay
 * (`/presentations/pair/:id/send` and `/presentations/pair/:id/inbox`).
 */
export function presentOnPair(
  ctl: Controller,
  pairId: string,
  deckId: string,
  slideId?: string,
  repeat = false,
  draft?: Presentation,
): boolean {
  // The same computer goes on with this deck; another one is let go.
  cleanup(ctl, active?.pairId !== pairId);
  const on = bridge(ctl, pairId);
  const ok = presentOnPairHost(ctl, on, pairId, deckId, slideId, repeat, draft);
  if (!ok) cleanup(ctl, false);
  return ok;
}

/** After a reload of Decks, or a phone that dropped the page: the show goes on in the core, and so it does in the room. */
export function resumePair(ctl: Controller): void {
  const pairId = markedPair();
  if (pairId) presentOnPairHost(ctl, bridge(ctl, pairId), pairId);
}

function bridge(ctl: Controller, pairId: string): ShowTv {
  const outputId = `pair-${pairId}`;
  const path = `/presentations/pair/${encodeURIComponent(pairId)}`;
  const ch = new MessageChannel();
  const abort = new AbortController();
  const state: ActivePairShow = {
    pairId,
    outputId,
    port: ch.port2,
    abort,
    closed: false,
    connected: true,
  };
  active = state;

  const ended = () => {
    if (state.closed) return;
    state.connected = false;
    clearInterval(state.look);
    setPairAway(false);
    setPairConnected(false);
  };

  // ---- to the room ----
  let queue: unknown[] = [];
  let sending = false;
  /** Something did not get there: the room is given all of it once it can be reached. */
  let missed = false;
  let heard = false;
  const send = async () => {
    if (sending) return;
    sending = true;
    while (queue.length && !state.closed && state.connected) {
      const m = queue.shift();
      const whole = (m as { t?: string } | null)?.t === 'live.state';
      try {
        await ask(`${path}/send`, { method: 'POST', json: m }, whole ? SEND_STATE_MS : SEND_MS, abort.signal);
        if (!missed) continue;
        missed = false;
        // As the room asks when it finds a gap, which it does only at the next step. Before its first word it is greeted anyway.
        if (heard && !state.closed)
          ch.port2.postMessage({ t: 'fallback.ready', v: 1, outputId, appliedSeq: -1 });
      } catch (e) {
        if (state.closed) break;
        if (isGone(e)) {
          ended();
          break;
        }
        // What waits is older than what the room is given next, and the core speaks every 2 s: that is the next try.
        missed = true;
        queue = [];
      }
    }
    sending = false;
  };
  ch.port2.onmessage = (ev: MessageEvent) => {
    if (state.closed || !state.connected) return;
    queue.push(ev.data);
    void send();
  };
  ch.port2.start();

  // ---- from the room ----
  let quiet = 0;
  let giveUp: (() => void) | undefined;
  state.look = setInterval(() => {
    quiet++;
    if (quiet < (heard ? QUIET_LOOKS : FIRST_LOOKS)) return;
    setPairAway(true);
    // The poll may wait on a connection that is gone.
    if (quiet % QUIET_LOOKS === 0) giveUp?.();
  }, LOOK_MS);

  void (async () => {
    /** Undefined: what was said before this page was there is not for it, a clicker's keys least of all. */
    let seq: number | undefined;
    let backoff = 250;
    while (!state.closed) {
      try {
        const res = await ask<{ seq: number; messages: unknown[]; claimed: boolean }>(
          `${path}/inbox?after=${seq ?? 0}${seq === undefined ? '&wait=0' : ''}`,
          {},
          POLL_MS,
          abort.signal,
          (give) => {
            giveUp = give;
          },
        );
        if (state.closed) return;
        backoff = 250;
        if (seq === undefined) {
          seq = res.seq;
          ctl.core.attachPort(outputId, ch.port1);
          continue;
        }
        if (res.seq > seq) seq = res.seq;
        if (res.messages.length) {
          heard = true;
          quiet = 0;
          setPairAway(false);
        }
        for (const m of res.messages) {
          if (state.closed) return;
          const obj = m as { t?: string; action?: unknown; key?: unknown } | null;
          if (obj && obj.t === 'pair.key') {
            handlePairKey(ctl, obj);
          } else {
            ch.port2.postMessage(m);
          }
        }
      } catch (e) {
        if (state.closed) return;
        if (isGone(e)) return ended();
        await pause(backoff);
        backoff = Math.min(3000, backoff * 2);
      }
    }
  })();

  return {
    connected: () => !state.closed && state.connected,
    end: () => {
      // Not the show that has taken its place.
      if (active === state) cleanup(ctl, true);
    },
  };
}
