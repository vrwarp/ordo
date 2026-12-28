/**
 * One device of the band to another, straight over the local network (design/44 §4). Before a word goes over it both prove
 * that they hold the band's key; the proof covers both certificates, so nobody in between can pass it on. The introduction is
 * the short text of a booth's (`pairCode.ts`): it goes through the hub, through a device both are linked to, or as a code
 * that one shows and the other reads.
 */
import { codeOf, printOf, readCode, sdpOf, writeCode } from './pairCode.ts';

const GATHER_MS = 1500;
/** Every browser takes a message this long; a longer one goes in pieces, the last of which says so. */
const PIECE = 12_000;
const MESSAGE_MAX = 4_000_000;

export type LinkOptions = {
  me: string;
  key: () => string | undefined;
  /** Proven, or over. */
  onState: (s: 'on' | 'off') => void;
  onText: (text: string) => void;
  /** Tests bring their own. */
  make?: () => RTCPeerConnection;
};

const nonce = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));

async function mac(key: string, text: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(text)))));
}

export class BandLink {
  other?: string;
  state: 'connecting' | 'on' | 'off' = 'connecting';
  readonly since = Date.now();
  private pc: RTCPeerConnection;
  private o: LinkOptions;
  private ch?: RTCDataChannel;
  private mine = nonce();
  private theirs?: string;
  private turn: Promise<void> = Promise.resolve();
  private parts: string[] = [];
  private long = 0;
  /** Words that come between the other's proof and the reading of it. */
  private early: string[] = [];

  constructor(o: LinkOptions) {
    this.o = o;
    this.pc = o.make ? o.make() : new RTCPeerConnection({ iceServers: [] });
    this.pc.ondatachannel = (ev) => this.take(ev.channel);
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === 'failed' || s === 'closed') this.close();
    };
  }

  async offer(): Promise<string> {
    this.take(this.pc.createDataChannel('band'));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    return this.half();
  }

  /** Undefined: that is no offer. */
  async answer(offer: string): Promise<string | undefined> {
    const c = readCode(offer);
    if (!c || c.to) return undefined;
    this.other = c.from;
    await this.pc.setRemoteDescription(sdpOf(c));
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    return this.half(c.ufrag);
  }

  /** False: it answers another offer. */
  async accept(answer: string): Promise<boolean> {
    const c = readCode(answer);
    if (!c?.to || this.pc.signalingState !== 'have-local-offer') return false;
    if (codeOf(this.pc.localDescription?.sdp ?? '', this.o.me).ufrag !== c.to) return false;
    this.other = c.from;
    await this.pc.setRemoteDescription(sdpOf(c));
    return true;
  }

  send(text: string): void {
    if (this.state !== 'on' || this.ch?.readyState !== 'open') return;
    try {
      for (let at = 0; at < text.length; at += PIECE)
        this.ch.send((at + PIECE >= text.length ? '1' : '0') + text.slice(at, at + PIECE));
    } catch {
      this.close();
    }
  }

  close(): void {
    if (this.state === 'off') return;
    this.state = 'off';
    try {
      this.pc.close();
    } catch {
      // It is over already.
    }
    this.o.onState('off');
  }

  private async half(to?: string): Promise<string> {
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

  private take(ch: RTCDataChannel): void {
    this.ch = ch;
    ch.onclose = () => this.close();
    const hello = () => ch.send(`h${JSON.stringify({ me: this.o.me, nonce: this.mine })}`);
    if (ch.readyState === 'open') hello();
    else ch.onopen = hello;
    ch.onmessage = (ev) => {
      const text = String(ev.data);
      if (text[0] === 'h')
        this.turn = this.turn.then(() => this.prove(text.slice(1))).catch(() => this.close());
      else if (this.state === 'on') this.piece(text);
      else if (this.early.length < 50) this.early.push(text);
    };
  }

  private piece(text: string): void {
    this.parts.push(text.slice(1));
    this.long += text.length;
    if (this.long > MESSAGE_MAX) {
      this.close();
      return;
    }
    if (text[0] !== '1') return;
    const all = this.parts.join('');
    this.parts = [];
    this.long = 0;
    this.o.onText(all);
  }

  /** What a proof is about: who to whom, both numbers of this one time, and both certificates. */
  private about(from: string, to: string, theirs: string, own: string, mine: boolean): string {
    const here = printOf(this.pc.localDescription?.sdp ?? '');
    const there = printOf(this.pc.remoteDescription?.sdp ?? '');
    return ['band', from, to, theirs, own, mine ? here : there, mine ? there : here].join('|');
  }

  private async prove(raw: string): Promise<void> {
    const m = JSON.parse(raw) as { me?: string; nonce?: string; proof?: string };
    const key = this.o.key();
    if (!key) {
      this.close();
      return;
    }
    if (m.me && m.nonce) {
      this.other = m.me;
      this.theirs = m.nonce;
      const proof = await mac(key, this.about(this.o.me, m.me, m.nonce, this.mine, true));
      this.ch?.send(`h${JSON.stringify({ proof })}`);
      return;
    }
    if (!m.proof || !this.other || !this.theirs || this.state !== 'connecting') return;
    if (m.proof !== (await mac(key, this.about(this.other, this.o.me, this.mine, this.theirs, false)))) {
      this.close();
      return;
    }
    this.state = 'on';
    this.o.onState('on');
    for (const t of this.early.splice(0)) this.piece(t);
  }
}
