import type { FallbackMessage } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { codeOf, readCode, sdpOf, writeCode } from './pairCode.ts';
import { fromFollower, Joiner, pieces, pipe, type Wire, wireEndpoint } from './peerBus.ts';
import { QR_MAX_BYTES } from './qr.ts';

const tick = () => new Promise((r) => setTimeout(r, 5));
const big = (n: number) => ({ t: 'live.state', v: 1, seq: n, state: { x: 'ä'.repeat(40_000) } }) as never;
const font = (bytes: Uint8Array<ArrayBuffer>) =>
  ({
    t: 'fallback.file.res',
    v: 1,
    reqId: 'r',
    hash: 'h',
    blob: new Blob([bytes], { type: 'font/ttf' }),
  }) as never;

/** A channel that takes nothing until it is told to. */
class Slow implements Wire {
  readyState = 'open';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onbufferedamountlow: ((ev: Event) => unknown) | null = null;
  sent: ArrayBuffer[] = [];
  send(d: ArrayBuffer): void {
    this.sent.push(d);
    this.bufferedAmount += d.byteLength;
  }
  drain(): void {
    while (this.bufferedAmount) {
      this.bufferedAmount = 0;
      this.onbufferedamountlow?.(new Event('x'));
    }
  }
}

describe('the bus to an iPad', () => {
  it('cuts a message into pieces of at most 16 KB and joins them again', () => {
    const j = new Joiner();
    const list = pieces(big(3));
    expect(list.length).toBeGreaterThan(4);
    expect(Math.max(...list.map((p) => p.byteLength))).toBeLessThanOrEqual(16 * 1024);
    const got = list.map((p) => j.push(p));
    expect(got.slice(0, -1).every((m) => m === undefined)).toBe(true);
    expect(got.at(-1)).toEqual(big(3));
  });

  it('leaves out what is no message', () => {
    const j = new Joiner();
    expect(j.push(new ArrayBuffer(0))).toBeUndefined();
    expect(j.push(new Uint8Array([1, 0, 0]).buffer)).toBeUndefined();
    expect(j.push(new Uint8Array([1, 0, 0, 0, 2, 123, 123]).buffer)).toBeUndefined();
    expect(j.push(pieces({ t: 'live.state', v: 99 } as never)[0]!)).toBeUndefined();
    expect(j.push(pieces({ t: 'fallback.hub', v: 1, hubUp: true })[0]!)).toMatchObject({ hubUp: true });
  });

  it('a slide passes a font that is on its way, and the font arrives whole', async () => {
    const bytes = new Uint8Array(1_000_000).map((_, i) => i % 251);
    const booth = new MessageChannel();
    const ch = new Slow();
    pipe(ch, booth.port1);
    const ep = wireEndpoint(booth.port2);
    ep.post(font(bytes));
    await tick();
    ep.post({ t: 'live.delta', v: 1, seq: 2, fromSeq: 1, event: { k: 'go' } } as never);
    await tick();
    ch.drain();

    const pad = new MessageChannel();
    const got: FallbackMessage[] = [];
    wireEndpoint(pad.port2).onMessage((m) => got.push(m));
    const at = pipe(new Slow(), pad.port1);
    for (const p of ch.sent) at.take(p);
    await tick();
    expect(got.map((m) => m.t)).toEqual(['live.delta', 'fallback.file.res']);
    const { blob } = got[1] as { blob: Blob };
    expect(blob.type).toBe('font/ttf');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    ep.close();
    at.close();
  });

  it('takes nothing from an iPad but how it is and what it needs', () => {
    const says = [
      'fallback.ready',
      'health',
      'fallback.file',
      'live.event',
      'live.delta',
      'live.state',
      'fallback.hub',
    ];
    expect(says.filter((t) => fromFollower({ t } as never))).toEqual(says.slice(0, 3));
  });
});

const PRINT = Array.from({ length: 32 }, (_, i) => (i * 7).toString(16).padStart(2, '0').toUpperCase()).join(
  ':',
);
const MDNS = '0a1b2c3d-1111-2222-3333-444455556666.local';
const SDP = [
  'v=0',
  'a=candidate:1 1 udp 2122260223 fe80::1 50001 typ host generation 0',
  `a=candidate:2 1 udp 2122260223 ${MDNS} 50002 typ host generation 0`,
  'a=candidate:3 1 udp 2122260223 192.168.8.21 50003 typ host generation 0',
  'a=candidate:4 1 tcp 1518280447 192.168.8.21 9 typ host tcptype active',
  'a=ice-ufrag:ab+/',
  'a=ice-pwd:0123456789abcdefghijkl+/',
  `a=fingerprint:sha-256 ${PRINT}`,
  '',
].join('\r\n');

describe('the code that introduces an iPad', () => {
  it('fits a QR code and says the same again', () => {
    const c = codeOf(SDP, 'boothid1');
    expect(c.at).toEqual(['192.168.8.21:50003', `${MDNS.slice(0, 36)}:50002`, '[fe80::1]:50001']);
    const text = writeCode(c);
    expect(text.length).toBeLessThanOrEqual(QR_MAX_BYTES);
    expect(readCode(text)).toEqual(c);
    const { type, sdp } = sdpOf(readCode(text)!);
    expect(type).toBe('offer');
    expect(sdp).toContain(`a=fingerprint:sha-256 ${PRINT}`);
    expect(sdp).toContain(` ${MDNS} 50002 typ host`);
    expect(sdp).toContain(' fe80::1 50001 typ host');
    expect(sdpOf(readCode(writeCode(codeOf(SDP, 'ipad0001', 'ab+/')))!)).toMatchObject({ type: 'answer' });
  });

  it('leaves out addresses it has no room for, and always keeps one', () => {
    const c = codeOf(SDP, 'boothid1');
    const text = writeCode({ ...c, at: Array.from({ length: 8 }, () => c.at[1]!) });
    expect(text.length).toBeLessThanOrEqual(QR_MAX_BYTES);
    expect(readCode(text)!.at.length).toBeGreaterThan(0);
  });

  it.each([
    'https://example.org',
    '',
    'ordo1|a|b',
    writeCode({ ...codeOf(SDP, 'boothid1'), ufrag: 'x\r\na=evil' }),
    writeCode({ ...codeOf(SDP, 'boothid1'), at: ['1.2.3.4 9 typ relay:1'] }),
  ])('is not taken for one: %j', (text) => expect(readCode(text)).toBeUndefined());
});
