import { CAST_ALIVE_MS, CAST_NAMESPACE, type FromTv, type ToTv } from '@ordo/protocol/cast.ts';
import { Hub, NotThere } from './hub.ts';
import { SHIFT_EVERY_MS, shiftAt } from './shift.ts';
import type { Show } from './show.ts';
import './style.css';

/**
 * The page a TV opens (design/46 §5). This first part is for any browser that has modules: it opens the pass, and says so
 * when something is wrong. What draws is loaded after it, and may not run on an old TV.
 */

/** What this page uses of Google's receiver library. */
type Receiver = {
  start(o: Record<string, unknown>): void;
  addCustomMessageListener(ns: string, fn: (e: { data: unknown }) => void): void;
  addEventListener(type: string, fn: () => void): void;
  sendCustomMessage(ns: string, to: string | undefined, m: unknown): void;
};
declare const cast: {
  framework: {
    CastReceiverContext: { getInstance(): Receiver };
    system: { EventType: { SENDER_CONNECTED: string }; MessageType: { JSON: string } };
  };
};

const context = cast.framework.CastReceiverContext.getInstance();
const say = (m: FromTv) => context.sendCustomMessage(CAST_NAMESPACE, undefined, m);
const hub = new Hub();

let show: Promise<Show> | undefined;
const drawing = () => {
  if (!show)
    show =
      'OffscreenCanvas' in window && 'createImageBitmap' in window && 'FontFace' in window
        ? import('./show.ts').then((x) => new x.Show(hub, say))
        : Promise.reject(new Error('too old'));
  return show;
};

async function hear(m: ToTv): Promise<void> {
  const failed = (why: 'pass' | 'file' | 'browser') => {
    if (m.t === 'show') say({ t: 'failed', n: m.n, why });
  };
  try {
    await hub.open(m.pass);
  } catch (e) {
    return failed(e instanceof NotThere && e.why === 'file' ? 'file' : 'pass');
  }
  let it: Show;
  try {
    it = await drawing();
  } catch {
    return failed('browser');
  }
  it.hear(m);
}

context.addCustomMessageListener(CAST_NAMESPACE, (e) => {
  void hear((typeof e.data === 'string' ? JSON.parse(e.data) : e.data) as ToTv);
});
context.addEventListener(cast.framework.system.EventType.SENDER_CONNECTED, () => say({ t: 'ready' }));
// A TV that has frozen says nothing any more: that is how the laptop knows.
setInterval(() => say({ t: 'alive' }), CAST_ALIVE_MS);

let step = 0;
setInterval(() => {
  const [x, y] = shiftAt(++step);
  document.body.style.transform = `translate(${x}px, ${y}px)`;
}, SHIFT_EVERY_MS);

context.start({
  // A slide is no media to Google's library: it would close the page of a TV where nothing plays.
  disableIdleTimeout: true,
  skipPlayersLoad: true,
  customNamespaces: { [CAST_NAMESPACE]: cast.framework.system.MessageType.JSON },
  statusText: 'ordo',
});
