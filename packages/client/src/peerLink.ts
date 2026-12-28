import type { FallbackMessage } from '@ordo/protocol';
import { codeOf, type PairCode, printOf, readCode, sdpOf, writeCode } from './pairCode.ts';
import { pieces, pipe } from './peerBus.ts';

/**
 * One connection between the booth and an iPad (design/42 step 12), on the main thread of either. Before anything of a
 * service goes over it both prove that they hold the key they were given when they were paired: the proof covers both
 * certificates, so nobody in between can pass it on. Addresses of the local network only: no server is asked for any.
 */
export type PeerState = 'connecting' | 'on' | 'off';

export type PeerOptions = {
  me: string;
  /** The key for this other side; undefined: they were never paired. */
  keyOf: (other: string) => Promise<string | undefined>;
  onState: (s: PeerState) => void;
  /** Proven: a port for the pieces is wanted now (`attach`). */
  onProven: (other: string) => void;
  /** The other side is not paired with this one, or could not prove it. */
  onStranger?: () => void;
};

/** The browser says when it has looked at every network; one that never does is not waited for longer than this. */
const GATHER_MS = 2000;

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
      if (typeof ev.data === 'string') void this.prove(ev.data).catch(() => this.refuse());
      else if (!this.theirs) this.refuse();
      else if (this.bridge) this.bridge.take(ev.data as ArrayBuffer);
      else this.queue.push(ev.data as ArrayBuffer);
    };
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

  private async prove(raw: string): Promise<void> {
    const m = JSON.parse(raw) as { me?: unknown; nonce?: unknown; proof?: unknown };
    if (typeof m.me === 'string' && typeof m.nonce === 'string') {
      if (this.theirs) return;
      this.theirs = m.nonce;
      this.other = m.me;
      const key = await this.o.keyOf(m.me);
      if (!key) return this.refuse();
      const proof = await mac(key, this.text(this.o.me, m.me, m.nonce, this.nonce, true));
      if (this.ch?.readyState === 'open') this.ch.send(JSON.stringify({ proof }));
      return;
    }
    if (typeof m.proof !== 'string' || !this.theirs || !this.other || this.proven) return;
    const key = await this.o.keyOf(this.other);
    if (
      !key ||
      m.proof !== (await mac(key, this.text(this.other, this.o.me, this.nonce, this.theirs, false)))
    )
      return this.refuse();
    this.proven = true;
    this.o.onProven(this.other);
    this.look();
  }
}

export { type PairCode, readCode };
