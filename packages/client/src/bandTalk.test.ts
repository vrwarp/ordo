import type { BandWord } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BandTalk, type HubHears } from './bandTalk.ts';

/** A network of devices: two connections that have each other's halves are linked, unless one is `cut` off. */
class Net {
  pcs = new Map<string, FakePc>();
  n = 0;
  make = () => new FakePc(this) as unknown as RTCPeerConnection;
}
class FakeChannel {
  readyState = 'connecting';
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (e: { data: string }) => void;
  other?: FakeChannel;
  send(data: string) {
    queueMicrotask(() => this.other?.readyState === 'open' && this.other.onmessage?.({ data }));
  }
  open(other: FakeChannel) {
    this.other = other;
    this.readyState = 'open';
    this.onopen?.();
  }
  end() {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    queueMicrotask(() => {
      this.onclose?.();
      this.other?.end();
    });
  }
}
class FakePc {
  net: Net;
  ufrag: string;
  sdp: string;
  localDescription?: { sdp: string };
  remoteDescription?: { sdp: string };
  signalingState = 'stable';
  iceGatheringState = 'complete';
  connectionState = 'new';
  ondatachannel?: (e: { channel: FakeChannel }) => void;
  onconnectionstatechange?: () => void;
  ch?: FakeChannel;
  constructor(net: Net) {
    this.net = net;
    const n = ++net.n;
    this.ufrag = `uf${String(n).padStart(4, '0')}`;
    const print = Array.from({ length: 32 }, (_, i) => ((n + i) % 256).toString(16).padStart(2, '0')).join(
      ':',
    );
    this.sdp = [
      `a=ice-ufrag:${this.ufrag}`,
      'a=ice-pwd:0123456789012345678901',
      `a=fingerprint:sha-256 ${print}`,
      `a=candidate:1 1 udp 2122260223 192.168.1.${n} 5000 typ host`,
    ].join('\r\n');
    net.pcs.set(this.ufrag, this);
  }
  createDataChannel() {
    this.ch = new FakeChannel();
    return this.ch;
  }
  createOffer = async () => ({ type: 'offer', sdp: this.sdp });
  createAnswer = async () => ({ type: 'answer', sdp: this.sdp });
  async setLocalDescription(d: { type: string }) {
    this.localDescription = { sdp: this.sdp };
    this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(d: { type: string; sdp: string }) {
    this.remoteDescription = { sdp: d.sdp };
    if (d.type !== 'answer') return;
    this.signalingState = 'stable';
    const other = this.net.pcs.get(/ice-ufrag:(\S+)/.exec(d.sdp)![1]!)!;
    const there = new FakeChannel();
    other.ch = there;
    other.ondatachannel?.({ channel: there });
    there.open(this.ch!);
    this.ch!.open(there);
  }
  close() {
    this.connectionState = 'closed';
    this.ch?.end();
  }
}

/** A hub that passes on; `down` ends every stream. */
class Hub {
  ends = new Map<string, HubHears>();
  words: BandWord[] = [];
  up = true;
  key = 'the key of the band';
  path = (dev: string) => (h: HubHears) => {
    this.ends.set(dev, h);
    queueMicrotask(() => this.up && h.onHello({ words: this.words, key: this.key, hub: Date.now() }));
    return {
      send: async (words: BandWord[]) => {
        if (!this.up) return false;
        const known = new Set(this.words.map((w) => w.id));
        const fresh = words.filter((w) => !known.has(w.id));
        this.words.push(...fresh);
        for (const e of this.ends.values())
          e.onWords(fresh.filter((w) => w.k !== 'rtc' || this.ends.get(w.to) === e));
        return true;
      },
      close: () => this.ends.delete(dev),
    };
  };
  down() {
    this.up = false;
    for (const e of this.ends.values()) e.onUp(false);
  }
  back() {
    this.up = true;
    this.words = [];
    for (const e of this.ends.values()) e.onHello({ words: [...this.words], key: this.key, hub: Date.now() });
  }
}

const realTimeout = globalThis.setTimeout;

describe('the band talks over the hub and from device to device', () => {
  let net: Net;
  let hub: Hub;
  let all: BandTalk[];
  const talk = (me: string, o: Partial<ConstructorParameters<typeof BandTalk>[0]> = {}) => {
    const t = new BandTalk({ me, by: () => me, hub: hub.path(me), make: net.make, onChange: () => {}, ...o });
    all.push(t);
    return t;
  };
  const wait = async (ms = 100) => {
    // The proofs are made by the real `crypto.subtle`, which no fake clock moves.
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(ms / 6);
      await new Promise((r) => realTimeout(r, 4));
    }
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    net = new Net();
    hub = new Hub();
    all = [];
  });
  afterEach(() => {
    for (const t of all) t.close();
    vi.useRealTimers();
  });
  const said = (t: BandTalk) => t.room.now(Date.now()).live;

  it('does not take somebody for here who left before it came in', async () => {
    const c = Date.now() - 60_000;
    hub.words = [{ id: 'old', dev: 'leah', by: 'Leah', c, k: 'here', links: 0 } as BandWord];
    const grace = talk('grace');
    await vi.waitFor(() => expect(grace.room.crew.has('leah')).toBe(true));
    expect(Date.now() - grace.room.crew.get('leah')!.heard).toBeGreaterThan(50_000);
  });
  it('links every two, and goes on without the hub: leading, a new key, somebody taking over', async () => {
    const [ben, grace, leah] = [talk('ben_'), talk('grace'), talk('leah')];
    await wait(4000);
    await wait(4000);
    expect([ben.linked(), grace.linked(), leah.linked()]).toEqual([2, 2, 2]);
    grace.say({ k: 'lead', plan: 'p', run: 'r' });
    grace.say({ k: 'go', run: 'r', item: 'i1', at: 0 });
    await wait();
    hub.down();
    grace.say({ k: 'go', run: 'r', item: 'i1', at: 3 });
    leah.say({ k: 'change', run: 'r', item: 'i1', change: { key: 'A' } });
    await wait();
    for (const t of all) expect(said(t)).toMatchObject({ pos: { at: 3 }, changed: { i1: { key: 'A' } } });
    ben.say({ k: 'lead', plan: 'p', run: 'r' });
    ben.say({ k: 'go', run: 'r', item: 'i2', at: 0 });
    await wait();
    for (const t of all) expect(said(t)).toMatchObject({ lead: { by: 'ben_' }, pos: { item: 'i2' } });
    // The hub was started again and knows nothing: it hears it all.
    hub.back();
    await wait();
    expect(hub.words.some((w) => w.k === 'change')).toBe(true);
    expect(hub.words.filter((w) => w.k === 'lead')).toHaveLength(1);
  });

  it('says the last minute again: a word that a link lost comes all the same', async () => {
    const [ben, grace] = [talk('ben_'), talk('grace')];
    await wait(4000);
    await wait(4000);
    hub.down();
    grace.say({ k: 'lead', plan: 'p', run: 'r' });
    await wait();
    const was = FakeChannel.prototype.send;
    FakeChannel.prototype.send = () => {};
    grace.say({ k: 'go', run: 'r', item: 'i2', at: 0 });
    await wait();
    FakeChannel.prototype.send = was;
    expect(said(ben).pos).toBeUndefined();
    await wait(4000);
    expect(said(ben).pos?.item).toBe('i2');
  });

  it('lets one without the hub hear through another, and hears each word once', async () => {
    const heard: BandWord[] = [];
    const [ben, grace] = [talk('ben_'), talk('grace', { onHeard: (w) => heard.push(...w) })];
    await wait(4000);
    hub.ends.get('grace')!.onUp(false);
    hub.ends.delete('grace');
    const w = ben.say({ k: 'next', next: { song: 's', title: 'Doxology' } });
    await wait();
    expect(said(grace).next?.title).toBe('Doxology');
    expect(heard.filter((x) => x.id === w.id)).toHaveLength(1);
    grace.say({ k: 'next', next: null });
    await wait();
    expect(hub.words.filter((x) => x.k === 'next')).toHaveLength(2);
  });

  it('links nobody who has another key, or none', async () => {
    const ben = talk('ben_');
    await wait();
    hub.key = 'another';
    const eve = talk('eve_');
    await wait(4000);
    await wait(4000);
    expect(ben.linked() + eve.linked()).toBe(0);
  });

  it('introduces two by codes when there is no hub', async () => {
    const alone = { hub: undefined, key: 'the key of the band' };
    const [ben, grace] = [talk('ben_', alone), talk('grace', alone)];
    ben.say({ k: 'lead', plan: 'p', run: 'r' });
    const first = await ben.showCode();
    const second = await grace.readCode(first);
    expect(await ben.readCode((second as { show: string }).show)).toEqual({ done: true });
    await wait();
    expect(said(grace).lead?.by).toBe('ben_');
    expect(await grace.readCode('nonsense')).toBeUndefined();
    // Whoever is linked to one of them is introduced to the other by it.
    const leah = talk('leah', alone);
    const code = await grace.showCode();
    const answer = await leah.readCode(code);
    await grace.readCode((answer as { show: string }).show);
    await wait(4000);
    await wait(4000);
    expect([ben.linked(), grace.linked(), leah.linked()]).toEqual([2, 2, 2]);
  });

  it('sends a long word in pieces', async () => {
    const [ben, grace] = [talk('ben_'), talk('grace')];
    await wait(4000);
    await wait(4000);
    hub.down();
    let got: BandWord | undefined;
    grace.room.hear = new Proxy(grace.room.hear, {
      apply: (f, me, a) => {
        got = (a[0] as BandWord[]).find((w) => w.k === 'song') ?? got;
        return Reflect.apply(f, me, a);
      },
    });
    ben.say({ k: 'song', song: { id: 's', text: 'la'.repeat(40_000) } });
    await wait();
    expect(got?.k === 'song' && (got.song as { text: string }).text).toHaveLength(80_000);
  });
});
