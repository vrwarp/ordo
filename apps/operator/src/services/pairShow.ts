import { api, ApiFailure } from '@ordo/client';
import type { Presentation } from '@ordo/domain';
import type { Controller } from './controller.ts';
import { presentOnPairHost, setPairConnected, type ShowAction, typeNumber } from './show.ts';

const PAIR_ACTIONS = new Set<string>([
  'next',
  'prev',
  'firstSlide',
  'lastSlide',
  'toggleBlankText',
  'toggleBlack',
]);

type ActivePairShow = {
  pairId: string;
  outputId: string;
  port: MessagePort;
  abort: AbortController;
  closed: boolean;
  connected: boolean;
};

let active: ActivePairShow | undefined;

function cleanup(ctl: Controller, revoke: boolean): void {
  const cur = active;
  if (!cur) return;
  active = undefined;
  cur.closed = true;
  cur.connected = false;
  cur.abort.abort();
  cur.port.onmessage = null;
  cur.port.close();
  ctl.core.detachPort(cur.outputId);
  if (revoke) {
    void api(`/pair/${encodeURIComponent(cur.pairId)}`, { method: 'DELETE' }).catch(() => undefined);
  }
}

function handlePairKey(ctl: Controller, msg: { action?: unknown; key?: unknown }): void {
  const action = typeof msg.action === 'string' ? msg.action : undefined;
  const key = typeof msg.key === 'string' ? msg.key : undefined;
  if (action === 'digit' && key) {
    typeNumber(ctl, key);
    return;
  }
  if (action === 'next' && key === 'Enter' && typeNumber(ctl, 'Enter')) return;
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
  cleanup(ctl, false);
  const outputId = `pair-${pairId}`;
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

  let sendChain: Promise<void> = Promise.resolve();
  ch.port2.onmessage = (ev: MessageEvent) => {
    if (state.closed) return;
    const payload = ev.data;
    sendChain = sendChain
      .then(async () => {
        if (state.closed) return;
        await api(`/presentations/pair/${encodeURIComponent(pairId)}/send`, {
          method: 'POST',
          json: payload,
          signal: abort.signal,
        });
      })
      .catch((e) => {
        if (state.closed) return;
        if (e instanceof ApiFailure && e.status === 404) {
          state.connected = false;
          setPairConnected(false);
        }
      });
  };
  ch.port2.start();
  ctl.core.attachPort(outputId, ch.port1);

  void (async () => {
    let seq = 0;
    let backoff = 250;
    while (!state.closed) {
      try {
        const res = await api<{ seq: number; messages: unknown[]; claimed: boolean }>(
          `/presentations/pair/${encodeURIComponent(pairId)}/inbox?after=${seq}`,
          { signal: abort.signal },
        );
        if (state.closed) return;
        backoff = 250;
        if (res.seq > seq) seq = res.seq;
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
        if (e instanceof ApiFailure && e.status === 404) {
          state.connected = false;
          setPairConnected(false);
          return;
        }
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(3000, backoff * 2);
      }
    }
  })();

  const ok = presentOnPairHost(
    ctl,
    {
      connected: () => !state.closed && state.connected,
      end: () => cleanup(ctl, true),
    },
    deckId,
    slideId,
    repeat,
    draft,
  );
  if (!ok) cleanup(ctl, false);
  return ok;
}
