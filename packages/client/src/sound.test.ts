import { describe, expect, it } from 'vitest';
import { packCode, unpackCode } from './pairBytes.ts';
import { type PairCode, readCode, writeCode } from './pairCode.ts';
import { mend, protect } from './reedSolomon.ts';
import { decibels, SILENT_DB, SOUND_MAX, SoundReader, soundSeconds, testSound, toSound } from './sound.ts';

/** The same numbers each time. */
function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const some = (n: number, seed: number) => {
  const r = dice(seed);
  return Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
};
const normal = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const loud = (x: Float32Array) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);

const CODE: PairCode = {
  from: 'aB3-_x9Q',
  to: 'q+/Z',
  ufrag: 'Xy9/',
  pwd: 'abcdefghijklmnopqrstuv+/',
  print: 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE',
  at: ['192.168.8.23:54321', '10.0.0.4:1024'],
};

type Room = {
  rate?: number;
  /** The two computers' clocks do not run alike. */
  drift?: number;
  volume?: number;
  /** Noise, against the sound's own strength. */
  noise?: number;
  echo?: boolean;
  hum?: number;
  lead?: number;
  gap?: [number, number];
};
/** What a microphone hears of `sound` in a room. */
function room(sound: Float32Array, o: Room, seed: number): Float32Array {
  const { rate = 48_000, drift = 0, volume = 0.05, noise = 0, echo, hum = 0, lead = 0.7, gap } = o;
  const r = dice(seed);
  let x = sound;
  if (echo) {
    x = new Float32Array(sound.length + 24_000);
    const paths = [[0, 1], ...Array.from({ length: 60 }, () => [r() * 0.35, 0] as number[])];
    for (const p of paths) if (p[0]) p[1] = 0.35 * Math.exp(-p[0]! / 0.09) * (r() < 0.5 ? -1 : 1);
    for (const [t, g] of paths) {
      const d = Math.round(t! * 48_000);
      for (let i = 0; i < sound.length; i++) x[i + d]! += sound[i]! * g!;
    }
  }
  const step = (48_000 / rate) * (1 + drift);
  const strong = loud(sound) * volume;
  return Float32Array.from({ length: Math.floor(x.length / step + (lead + 0.8) * rate) }, (_, i) => {
    const at = (i - lead * rate) * step;
    const k = Math.floor(at);
    const f = at - k;
    const t = i / rate - lead;
    const off = gap && t > gap[0] && t < gap[1];
    const heard = off ? 0 : ((x[k] ?? 0) * (1 - f) + (x[k + 1] ?? 0) * f) * volume;
    return heard + normal(r) * strong * noise + Math.sin(2 * Math.PI * 2203 * (i / rate)) * strong * hum;
  });
}
function hear(mic: Float32Array, rate = 48_000, piece = 2048): Uint8Array[] {
  const got: Uint8Array[] = [];
  const reader = new SoundReader(rate, (d) => got.push(d));
  for (let i = 0; i < mic.length; i += piece) reader.push(mic.subarray(i, i + piece));
  return got;
}

describe('a pair code as bytes', () => {
  it("comes out as it went in, in two thirds of the text's length", () => {
    const b = packCode(CODE);
    expect(unpackCode(b)).toEqual(CODE);
    expect(b.length).toBeLessThan(writeCode(CODE).length * 0.67);
    expect(readCode(writeCode(unpackCode(b)!))).toEqual(CODE);
  });

  it('carries a hidden address, an IPv6 one, and the longer names of Firefox', () => {
    const c = {
      ...CODE,
      to: undefined,
      ufrag: '0a1b2c3d',
      pwd: '0123456789abcdef0123456789abcdef',
      at: ['01234567-89ab-cdef-0123-456789abcdef:5000', '[fe80::1:2]:60000'],
    };
    const { to, ...got } = unpackCode(packCode(c))!;
    expect(to).toBeUndefined();
    expect(got).toEqual({
      from: c.from,
      ufrag: c.ufrag,
      pwd: c.pwd,
      print: c.print,
      at: [c.at[0], '[fe80:0000:0000:0000:0000:0000:0001:0002]:60000'],
    });
    expect(readCode(writeCode(unpackCode(packCode(c))!))).toBeDefined();
  });

  it('is nothing when the bytes are something else', () => {
    for (let i = 0; i < 300; i++) expect(readable(some(1 + (i % 90), i))).toBe(true);
    expect(unpackCode(packCode(CODE).slice(0, 40))).toBeUndefined();
  });
});
/** What is made of any bytes is refused, or no code that `readCode` would take for one it is not. */
const readable = (b: Uint8Array) => {
  const c = unpackCode(b);
  return !c || typeof writeCode(c) === 'string';
};

describe('bytes with parity', () => {
  it('mends as many as half the parity, and says so when it is more', () => {
    const data = some(80, 1);
    const r = dice(2);
    for (let wrong = 0; wrong <= 16; wrong++)
      for (let n = 0; n < 20; n++) {
        const b = protect(data, 32);
        const at = new Set<number>();
        while (at.size < wrong) at.add(Math.floor(r() * b.length));
        for (const i of at) b[i]! ^= 1 + Math.floor(r() * 255);
        expect(mend(b, 32)).toEqual(data);
      }
    for (let n = 0; n < 50; n++) {
      const b = protect(data, 32);
      for (let i = 0; i < 40; i++) b[i * 2]! ^= 1 + Math.floor(r() * 255);
      expect(mend(b, 32)).toBeUndefined();
    }
  });
});

describe('a code by sound', () => {
  const data = packCode(CODE);
  const sound = toSound(data, 48_000);

  it('takes about five seconds and never clips', () => {
    expect(soundSeconds(data.length)).toBeLessThan(6);
    expect(sound.every((x) => Math.abs(x) <= 1)).toBe(true);
  });

  it.each<[string, Room]>([
    ['in silence', {}],
    ['very quietly', { volume: 0.002, noise: 0.1 }],
    ['in noise as loud as itself', { noise: 1 }],
    ['in a room that echoes', { echo: true, noise: 0.3 }],
    ['at 44.1 kHz', { rate: 44_100, noise: 0.3 }],
    ['at 16 kHz', { rate: 16_000, noise: 0.2 }],
    ['between two clocks that differ', { drift: 0.0003, noise: 0.3 }],
    ['over a tone that somebody holds', { hum: 2, noise: 0.2 }],
    ['with a quarter of a second missing', { gap: [2, 2.25], noise: 0.2 }],
  ])('is heard %s', (_, o) => {
    for (let seed = 1; seed <= 2; seed++)
      expect(hear(room(sound, { ...o, lead: 0.3 + seed * 0.31 }, seed), o.rate)).toEqual([data]);
  });

  it('is heard twice when it is said twice, and whatever its length', () => {
    const twice = new Float32Array(sound.length * 2 + 9000);
    twice.set(sound, 3000);
    twice.set(sound, sound.length + 6000);
    expect(hear(twice)).toEqual([data, data]);
    for (const n of [1, 2, 3, 50, SOUND_MAX]) {
      const d = some(n, n);
      expect(hear(room(toSound(d, 48_000), { noise: 0.2 }, n))).toEqual([d]);
    }
  });

  it('has a level that follows how loud it is', () => {
    expect(decibels(new Float32Array(2048))).toBe(SILENT_DB);
    expect(decibels(new Float32Array(2048).fill(1))).toBeCloseTo(0, 1);
    expect(decibels(new Float32Array(2048).fill(0.01))).toBeCloseTo(-40, 1);
    expect(testSound(48_000).every((x) => Math.abs(x) <= 1)).toBe(true);
  });

  it('is not heard in noise, in music, or when most of it is gone', () => {
    const r = dice(9);
    expect(hear(Float32Array.from({ length: 480_000 }, () => normal(r) * 0.1))).toEqual([]);
    const chord = [220, 440, 1760, 2093, 2637, 3520, 4186];
    const music = Float32Array.from(
      { length: 480_000 },
      (_, i) =>
        chord.reduce(
          (a, f, k) => a + Math.sin((2 * Math.PI * f * (1 + ((i / 12_000) | 0) * 0.06) * i) / 48_000 + k),
          0,
        ) * 0.05,
    );
    expect(hear(music)).toEqual([]);
    expect(hear(testSound(48_000))).toEqual([]);
    expect(hear(room(sound, { gap: [1, 3.5] }, 1))).toEqual([]);
    expect(hear(room(sound, { noise: 8 }, 1))).toEqual([]);
  });
});
