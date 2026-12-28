import type { FallbackMessage } from '@ordo/protocol';
import { codeOf, type PairCode, printOf, readCode, sdpOf, writeCode } from './pairCode.ts';
import { pieces, pipe } from './peerBus.ts';

/**
 * One connection between the booth and an iPad (design/42 step 12), on the main thread of either. Before anything of a
 * service goes over it both prove that they hold the key they were given when they were paired: the proof covers both
 * certificates, so nobody in between can pass it on. Addresses of the local network only: no server is asked for any.
 */
export type PeerState = 'connecting' | 'on' | 'off';

/** Which stage page an iPad has open. */
export type PeerWho = { outputId: string; lectern?: boolean };

export type PeerOptions = {
  me: string;
  /** The key for this other side; undefined: they were never paired. */
  keyOf: (other: string) => Promise<string | undefined>;
  onState: (s: PeerState) => void;
  /** Proven: a port for the pieces is wanted now (`attach`). */
  onProven: (other: string) => void;
  /** The other side is not paired with this one, or could not prove it. */
  onStranger?: () => void;
  /**
   * The booth's side of an introduction by code: an iPad that has no key with this booth asks for one. A person says yes (the
   * new key) or no. `number` is the same on both screens when nobody stands between the two.
   */
  ask?: (other: string, who: PeerWho, number: string) => Promise<string | undefined>;
  /** The iPad's side of it. */
  take?: {
    who: PeerWho;
    /** The booth's person is being asked. */
    onAsking: (number: string) => void;
    onKey: (other: string, key: string) => Promise<void>;
    onRefused: () => void;
  };
};

/** The browser says when it has looked at every network; one that never does is not waited for longer than this. */
const GATHER_MS = 2000;

/** A "no" is on its way for this long before the connection is closed. */
const NO_MS = 300;

const id = (bytes: number) =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
export const newPeerId = (): string => id(6);
export const newPeerKey = (): string => id(32);

/** WebRTC and the keys need a page that was opened over https. */
export const canPair = (): boolean =>
  typeof RTCPeerConnection !== 'undefined' && !!globalThis.crypto?.subtle && globalThis.isSecureContext;

async function mac(key: string, text: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const b = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
  return btoa(String.fromCharCode(...b));
}

export class PeerLink {
  readonly pc: RTCPeerConnection;
  other?: string;
  state: PeerState = 'connecting';
  proven = false;
  private ch?: RTCDataChannel;
  private o: PeerOptions;
  private nonce = id(16);
  private theirs?: string;
  private who?: PeerWho;
  private asking = false;
  private turn: Promise<void> = Promise.resolve();
  private queue: ArrayBuffer[] = [];
  private bridge?: { take(p: ArrayBuffer): void; close(): void };
  private closed = false;

  constructor(o: PeerOptions) {
    this.o = o;
    this.pc = new RTCPeerConnection({ iceServers: [] });
    this.pc.ondatachannel = (ev) => this.take(ev.channel);
    this.pc.onconnectionstatechange = () => this.look();
  }

  /** The booth's half. */
  async offer(): Promise<string> {
    this.take(this.pc.createDataChannel('ordo'));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    return this.written();
  }

  /** The iPad's half: answers an offer. */
  async answer(offer: PairCode): Promise<string> {
    await this.pc.setRemoteDescription(sdpOf(offer));
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    return this.written(offer.ufrag);
  }

  /** The answer to this link's offer; false when it answers another one. */
  async accept(answer: PairCode): Promise<boolean> {
    if (this.pc.signalingState !== 'have-local-offer') return false;
    if (codeOf(this.pc.localDescription?.sdp ?? '', this.o.me).ufrag !== answer.to) return false;
    await this.pc.setRemoteDescription(sdpOf(answer));
    return true;
  }

  /** The end of a worker that cuts and joins the pieces (`wireEndpoint`); a restarted worker brings a new one. */
  attach(port: MessagePort): void {
    if (!this.ch) return;
    this.bridge?.close();
    this.bridge = pipe(this.ch, port);
    for (const p of this.queue.splice(0)) this.bridge.take(p);
  }

  /** Tests: a message past the worker that would have made it. */
  say(m: object): void {
    if (this.ch) for (const p of pieces(m as FallbackMessage)) this.ch.send(p);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.bridge?.close();
    this.pc.close();
    this.set('off');
  }

  private async written(to?: string): Promise<string> {
    if (this.pc.iceGatheringState !== 'complete')
      await new Promise<void>((done) => {
        const t = setTimeout(done, GATHER_MS);
        this.pc.addEventListener('icegatheringstatechange', () => {
          if (this.pc.iceGatheringState !== 'complete') return;
          clearTimeout(t);
          done();
        });
      });
    return writeCode(codeOf(this.pc.localDescription?.sdp ?? '', this.o.me, to));
  }

  private set(s: PeerState): void {
    if (this.state === s) return;
    this.state = s;
    this.o.onState(s);
  }

  /** 'failed' is not the end: an iPad that wakes up may answer again, and until it is introduced anew this is all there is. */
  private look(): void {
    const c = this.pc.connectionState;
    if (this.proven && c === 'connected' && this.ch?.readyState === 'open') this.set('on');
    else if (c === 'disconnected' || c === 'failed' || c === 'closed') this.set('off');
  }

  private take(ch: RTCDataChannel): void {
    this.ch = ch;
    ch.binaryType = 'arraybuffer';
    ch.onclose = () => this.close();
    const hello = () => ch.send(JSON.stringify({ me: this.o.me, nonce: this.nonce }));
    if (ch.readyState === 'open') hello();
    else ch.onopen = hello;
    ch.onmessage = (ev) => {
      if (typeof ev.data === 'string') this.hear(ev.data);
      else if (!this.theirs) this.refuse();
      else if (this.bridge) this.bridge.take(ev.data as ArrayBuffer);
      else this.queue.push(ev.data as ArrayBuffer);
    };
  }

  /** One after the other: what a message changes holds for the next. */
  private hear(raw: string): void {
    this.turn = this.turn.then(() => this.prove(raw)).catch(() => this.refuse());
  }

  private tell(m: object): void {
    if (this.ch?.readyState === 'open') this.ch.send(JSON.stringify(m));
  }

  private refuse(): void {
    this.o.onStranger?.();
    this.close();
  }

  private text(from: string, to: string, theirNonce: string, ownNonce: string, own: boolean): string {
    const here = printOf(this.pc.localDescription?.sdp ?? '');
    const there = printOf(this.pc.remoteDescription?.sdp ?? '');
    return [from, to, theirNonce, ownNonce, own ? here : there, own ? there : here].join('|');
  }

  /** Four figures out of both certificates. */
  private async number(): Promise<string> {
    const prints = [this.pc.localDescription, this.pc.remoteDescription].map((d) => printOf(d?.sdp ?? ''));
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(prints.sort().join('|')));
    return String(new DataView(b).getUint32(0) % 10_000).padStart(4, '0');
  }

  private async sendProof(key: string): Promise<void> {
    if (!this.other || !this.theirs) return;
    this.tell({ proof: await mac(key, this.text(this.o.me, this.other, this.theirs, this.nonce, true)) });
  }

  /** Not awaited by what is heard meanwhile: a person takes their time. */
  private async askPerson(): Promise<void> {
    if (!this.o.ask || !this.other || !this.who || this.asking || this.proven) return;
    this.asking = true;
    this.tell({ asking: true });
    const key = await this.o.ask(this.other, this.who, await this.number());
    if (this.closed) return;
    if (!key) {
      this.tell({ no: true });
      setTimeout(() => this.refuse(), NO_MS);
      return;
    }
    this.asking = false;
    this.tell({ key });
    await this.sendProof(key);
  }

  private async prove(raw: string): Promise<void> {
    const { ask, take } = this.o;
    const m = JSON.parse(raw) as Record<string, unknown>;
    if (typeof m.me === 'string' && typeof m.nonce === 'string') {
      if (this.theirs) return;
      this.theirs = m.nonce;
      this.other = m.me;
      const key = await this.o.keyOf(m.me);
      if (take) this.tell({ who: take.who, need: !key });
      if (key) return this.sendProof(key);
      if (!ask && !take) this.refuse();
      return;
    }
    if (!this.theirs || !this.other || this.proven) return;
    if (ask && m.who && typeof m.who === 'object') {
      const { outputId, lectern } = m.who as Record<string, unknown>;
      if (typeof outputId !== 'string' || outputId.length > 64) return this.refuse();
      this.who = { outputId, ...(lectern === true ? { lectern } : {}) };
      if (m.need === true || !(await this.o.keyOf(this.other)))
        void this.askPerson().catch(() => this.refuse());
      return;
    }
    if (take && m.asking === true) return take.onAsking(await this.number());
    if (take && m.no === true) {
      take.onRefused();
      return this.close();
    }
    if (take && typeof m.key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(m.key)) {
      await take.onKey(this.other, m.key);
      return this.sendProof(m.key);
    }
    // One made with a key that is about to be replaced says nothing.
    if (typeof m.proof !== 'string' || this.asking) return;
    const key = await this.o.keyOf(this.other);
    if (
      !key ||
      m.proof !== (await mac(key, this.text(this.other, this.o.me, this.nonce, this.theirs, false)))
    ) {
      if (ask && this.who) void this.askPerson().catch(() => this.refuse());
      else if (!take) this.refuse();
      return;
    }
    this.proven = true;
    this.o.onProven(this.other);
    this.look();
  }
}

export { type PairCode, readCode };
