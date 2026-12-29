import { newPeerId, PeerLink, readCode } from '@ordo/client/peerLink.ts';

/**
 * One device leads and the others follow, over the connection ordo uses between Booth and an iPad (ADR 0038). There is no
 * server and nothing secret here, so all of them share one key.
 */
const KEY = 'ipad-test-is-no-secret-of-anybody-1234567890';
const BEAT_MS = 1000;
/** After this long without a word the follower says that it does not follow. */
export const SILENT_MS = 4000;

type Told =
  | { k: 'at'; n: number; section: number }
  | { k: 'beat' }
  | { k: 'seen'; n: number }
  | { k: 'name'; name: string };

const pack = (m: Told): ArrayBuffer => {
  const text = new TextEncoder().encode(JSON.stringify(m));
  const all = new Uint8Array(1 + text.length);
  // the first byte is the lane of the wire (peerBus.ts `pipe`)
  all[0] = 1;
  all.set(text, 1);
  return all.buffer;
};
const unpack = (b: ArrayBuffer): Told => JSON.parse(new TextDecoder().decode(new Uint8Array(b, 1))) as Told;

function wire(link: PeerLink, on: (m: Told) => void): (m: Told) => void {
  const ch = new MessageChannel();
  link.attach(ch.port1);
  ch.port2.onmessage = (ev) => ev.data instanceof ArrayBuffer && on(unpack(ev.data));
  return (m) => {
    const b = pack(m);
    ch.port2.postMessage(b, [b]);
  };
}

export const median = (list: readonly number[]): number =>
  list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]! : 0;

export type Follower = { id: string; name: string; on: boolean; times: number[]; missed: number };

export class Leader {
  readonly me = newPeerId();
  followers = new Map<
    string,
    Follower & { say: (m: Told) => void; link: PeerLink; waits?: { n: number; at: number } }
  >();
  code = '';
  section = 0;
  problem = '';
  private n = 0;
  private open?: PeerLink;
  private timer: ReturnType<typeof setInterval>;
  private changed: () => void;

  constructor(changed: () => void) {
    this.changed = changed;
    this.timer = setInterval(() => {
      for (const f of this.followers.values()) if (f.on) f.say({ k: 'beat' });
    }, BEAT_MS);
  }

  /** A code is good for one follower. */
  async newCode(): Promise<void> {
    if (this.open && !this.open.proven) this.open.close();
    // The used one goes at once: the next iPad may already be looking.
    this.code = '';
    this.changed();
    const link: PeerLink = new PeerLink({
      me: this.me,
      keyOf: async () => KEY,
      onState: (s) => {
        const f = link.other ? this.followers.get(link.other) : undefined;
        if (f?.link === link) f.on = s === 'on';
        this.changed();
      },
      onProven: (id) => this.join(id, link),
    });
    this.open = link;
    const code = await link.offer();
    if (this.open !== link) return;
    this.code = code;
    this.changed();
  }

  async read(text: string): Promise<void> {
    const code = readCode(text);
    if (!code?.to || !this.open) return;
    this.problem = (await this.open.accept(code))
      ? ''
      : 'That was the answer to an earlier code. Hold it to this one again.';
    this.changed();
  }

  private join(id: string, link: PeerLink): void {
    const before = this.followers.get(id);
    const f = {
      id,
      name: before?.name ?? 'iPad',
      on: true,
      times: before?.times ?? [],
      missed: before?.missed ?? 0,
      link,
      say: wire(link, (m) => this.heard(id, m)),
    };
    this.followers.set(id, f);
    before?.link.close();
    f.say({ k: 'at', n: this.n, section: this.section });
    void this.newCode();
    this.changed();
  }

  private heard(id: string, m: Told): void {
    const f = this.followers.get(id);
    if (!f) return;
    if (m.k === 'name') f.name = m.name || 'iPad';
    if (m.k === 'seen' && f.waits?.n === m.n) {
      f.times.push(performance.now() - f.waits.at);
      f.waits = undefined;
    }
    this.changed();
  }

  go(section: number): void {
    this.section = section;
    this.n++;
    for (const f of this.followers.values()) {
      if (f.waits) f.missed++;
      f.waits = { n: this.n, at: performance.now() };
      if (f.on) f.say({ k: 'at', n: this.n, section });
    }
    this.changed();
  }

  close(): void {
    clearInterval(this.timer);
    this.open?.close();
    for (const f of this.followers.values()) f.link.close();
  }
}

export class FollowerSide {
  answer = '';
  problem = '';
  section = 0;
  /** `performance.now` stops while an iPad sleeps, so this is the clock. */
  heardAt = 0;
  changes = 0;
  private me = newPeerId();
  private link?: PeerLink;
  private name: string;
  private changed: () => void;
  constructor(name: string, changed: () => void) {
    this.name = name;
    this.changed = changed;
  }

  get follows(): boolean {
    return Date.now() - this.heardAt < SILENT_MS;
  }

  async read(text: string): Promise<void> {
    const offer = readCode(text);
    if (!offer || offer.to) {
      this.problem = 'This is not the code of a device that leads.';
      return this.changed();
    }
    this.link?.close();
    const link: PeerLink = new PeerLink({
      me: this.me,
      keyOf: async () => KEY,
      onState: () => this.changed(),
      onProven: () => {
        const say = wire(link, (m) => {
          this.heardAt = Date.now();
          if (m.k === 'at') {
            this.section = m.section;
            this.changes++;
            // once it is on the screen, not when it has arrived
            requestAnimationFrame(() => requestAnimationFrame(() => say({ k: 'seen', n: m.n })));
          }
          this.changed();
        });
        say({ k: 'name', name: this.name });
        this.answer = '';
      },
    });
    this.link = link;
    try {
      this.answer = await link.answer(offer);
      this.problem = '';
    } catch (e) {
      this.problem = `The code could not be used: ${String(e)}`;
    }
    this.changed();
  }

  close(): void {
    this.link?.close();
  }
}
