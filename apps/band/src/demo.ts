/**
 * The Pages demo without a hub: Booth's tab and the band's tabs of one browser hear each other over a channel of the browser,
 * which stands in for the hub's stream.
 */
import { DEMO, demoHubMode, type HubHears, type HubPath, hubPath } from '@ordo/client';
import { BAND_CHANNEL } from '@ordo/domain';

export function demoPath(me: string): ((h: HubHears) => HubPath) | undefined {
  if (!DEMO) return undefined;
  return (h) => {
    let path: HubPath | undefined;
    let over = false;
    const waits: Parameters<HubPath['send']>[0] = [];
    void demoHubMode().then((mode) => {
      if (over) return;
      path = mode === 'vm' ? hubPath(h, me) : channelPath(h);
      if (waits.length) void path.send(waits);
    });
    return {
      send: async (w) => {
        if (path) return path.send(w);
        waits.push(...w);
        return true;
      },
      wake: () => path?.wake?.(),
      close: () => {
        over = true;
        path?.close();
      },
    };
  };
}

function channelPath(h: HubHears): HubPath {
  const ch = new BroadcastChannel(BAND_CHANNEL);
  ch.onmessage = (ev) => {
    const m = ev.data as { words?: unknown[]; poke?: true; ask?: true };
    if (m.words) h.onWords(m.words);
    if (m.poke) h.onPoke();
  };
  queueMicrotask(() => {
    h.onHello({ words: [], hub: Date.now() });
    ch.postMessage({ ask: true });
  });
  return {
    send: async (words) => {
      ch.postMessage({ words });
      return true;
    },
    close: () => ch.close(),
  };
}
