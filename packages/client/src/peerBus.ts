import type { FallbackMessage } from '@ordo/protocol';
import { type BusEndpoint, validBusMessage } from './fallback.ts';

/**
 * The fallback bus to another computer (design/42 step 12): the booth and an iPad talk over a WebRTC data channel, which
 * lives on the main thread of both. The workers cut a message into pieces and join them again (`wireEndpoint`), so that a
 * whole service goes through a page's main thread as small buffers it only passes on (`pipe`).
 *
 * A piece: one byte (`LAST`, `FILE`), then up to `PIECE` bytes of the message. A message: the length of its JSON in four
 * bytes, the JSON, and a file's bytes. Files have a lane of their own: a slide does not wait behind a font.
 */
const PIECE = 16 * 1024 - 1;
const LAST = 1;
const FILE = 2;
/** What a data channel may have waiting inside the browser; the rest waits in the lanes, where a slide can pass a file. */
const HIGH = 256 * 1024;
const LOW = 64 * 1024;
/** One message holds at most this: a font or a whole service, never an endless one. */
const MESSAGE_MAX = 256 * 1024 * 1024;

export function pieces(m: FallbackMessage, file?: Uint8Array): ArrayBuffer[] {
  const json = new TextEncoder().encode(JSON.stringify(m));
  const all = new Uint8Array(4 + json.length + (file?.length ?? 0));
  new DataView(all.buffer).setUint32(0, json.length);
  all.set(json, 4);
  if (file) all.set(file, 4 + json.length);
  const lane = m.t === 'fallback.file.res' ? FILE : 0;
  const out: ArrayBuffer[] = [];
  for (let at = 0; at < all.length; at += PIECE) {
    const part = all.subarray(at, at + PIECE);
    const p = new Uint8Array(1 + part.length);
    p[0] = lane | (at + PIECE >= all.length ? LAST : 0);
    p.set(part, 1);
    out.push(p.buffer);
  }
  return out;
}

/** Joins the pieces of both lanes; answers each message as it is complete. What cannot be read is left out. */
export class Joiner {
  private lanes: { parts: Uint8Array[]; bytes: number }[] = [
    { parts: [], bytes: 0 },
    { parts: [], bytes: 0 },
  ];

  push(piece: ArrayBuffer): FallbackMessage | undefined {
    const p = new Uint8Array(piece);
    if (!p.length) return undefined;
    const lane = this.lanes[p[0]! & FILE ? 1 : 0]!;
    lane.parts.push(p.subarray(1));
    lane.bytes += p.length - 1;
    if (lane.bytes > MESSAGE_MAX) {
      lane.parts = [];
      lane.bytes = 0;
      return undefined;
    }
    if (!(p[0]! & LAST)) return undefined;
    const all = new Uint8Array(lane.bytes);
    let at = 0;
    for (const x of lane.parts) {
      all.set(x, at);
      at += x.length;
    }
    lane.parts = [];
    lane.bytes = 0;
    if (all.length < 4) return undefined;
    const json = new DataView(all.buffer).getUint32(0);
    try {
      const m = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + json))) as FallbackMessage;
      if (!validBusMessage(m)) return undefined;
      if (m.t !== 'fallback.file.res' || m.error) return m;
      return {
        ...m,
        blob: new Blob([all.subarray(4 + json)], { type: (m as { mime?: string }).mime ?? '' }),
      };
    } catch {
      return undefined;
    }
  }
}

/** What a follower may say: that it is ready, how it is, and that it needs a file. It never says what to show. */
export const fromFollower = (m: FallbackMessage): boolean =>
  m.t === 'fallback.ready' || m.t === 'health' || m.t === 'fallback.file';

/** The worker's end: a bus endpoint over a port whose other end is a `pipe`. */
export function wireEndpoint(
  port: MessagePort,
  accept: (m: FallbackMessage) => boolean = () => true,
): BusEndpoint {
  let open = true;
  const subs = new Set<(m: FallbackMessage) => void>();
  const joiner = new Joiner();
  port.onmessage = (ev) => {
    if (ev.data === 'closed') open = false;
    if (!(ev.data instanceof ArrayBuffer)) return;
    const m = joiner.push(ev.data);
    if (m && accept(m)) for (const fn of subs) fn(m);
  };
  port.start?.();
  const send = (list: ArrayBuffer[]) => {
    if (open) for (const p of list) port.postMessage(p, [p]);
  };
  return {
    kind: 'port',
    far: true,
    post(m) {
      if (!open) return;
      if (m.t !== 'fallback.file.res' || !m.blob) return send(pieces(m));
      const { blob, ...rest } = m;
      void blob.arrayBuffer().then(
        (b) => send(pieces({ ...rest, mime: blob.type } as FallbackMessage, new Uint8Array(b))),
        () => send(pieces({ ...rest, error: 'missing' })),
      );
    },
    onMessage(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    alive: () => open,
    close() {
      open = false;
      subs.clear();
      port.close();
    },
  };
}

/** What `pipe` needs of an RTCDataChannel (tests pass their own). */
export type Wire = {
  readonly readyState: string;
  readonly bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  onbufferedamountlow: ((ev: Event) => unknown) | null;
  send(data: ArrayBuffer): void;
};

/** The main thread's end: passes pieces between the port and the channel, a slide's before a file's. */
export function pipe(ch: Wire, port: MessagePort): { take(piece: ArrayBuffer): void; close(): void } {
  const lanes: ArrayBuffer[][] = [[], []];
  const pump = () => {
    while (ch.readyState === 'open' && ch.bufferedAmount < HIGH) {
      const next = lanes[0]!.shift() ?? lanes[1]!.shift();
      if (!next) return;
      try {
        ch.send(next);
      } catch {
        return;
      }
    }
  };
  ch.bufferedAmountLowThreshold = LOW;
  ch.onbufferedamountlow = pump;
  port.onmessage = (ev) => {
    if (!(ev.data instanceof ArrayBuffer)) return;
    lanes[new Uint8Array(ev.data, 0, 1)[0]! & FILE ? 1 : 0]!.push(ev.data);
    pump();
  };
  port.start?.();
  return {
    take: (piece) => port.postMessage(piece, [piece]),
    close() {
      port.postMessage('closed');
      port.close();
    },
  };
}
