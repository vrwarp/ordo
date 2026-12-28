import { mend, protect } from './reedSolomon.ts';

/**
 * A few bytes said by one computer's loudspeaker and heard by another's microphone (design/42 step 12). First a sweep, by
 * which the listener knows where it begins; then six tones at a time, each one of sixteen: three bytes. No library: the
 * one there is for it makes code as it runs, which our pages do not allow (ADR 0038).
 */
const SWEEP_S = 0.25;
const PAUSE_S = 0.05;
const SYMBOL_S = 0.128;
/** Of a symbol only its later part is listened to: the room still sounds of the one before. */
const SKIP_S = 0.04;
const RAMP_S = 0.006;
/** Tones the loudspeaker of a tablet makes and its microphone hears. */
const LOW = 1500;
const STEP = 46.875;
const VOICES = 6;
const VALUES = 16;
const HIGH = LOW + STEP * VOICES * VALUES;
/** Of the header's six bytes four are parity: the length, twice. */
const HEAD = 6;
const HEAD_PARITY = 4;
export const PARITY = 32;
export const SOUND_MAX = 160;

/** Which tone says `value` of `voice`: another at each symbol, so that one the room swallows is not always missed. */
const toneOf = (symbol: number, voice: number, value: number): number =>
  LOW + STEP * (((voice + symbol) % VOICES) * VALUES + ((value + symbol * 5) % VALUES) + 0.5);

const symbolsOf = (bytes: number) => Math.ceil(bytes / 3);
const firstAt = SWEEP_S + PAUSE_S;
const lengthOf = (data: number) => firstAt + SYMBOL_S * (symbolsOf(HEAD) + symbolsOf(data + PARITY));
export const soundSeconds = (bytes: number): number => lengthOf(bytes);

function sweep(rate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.round(SWEEP_S * rate));
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const edge = Math.min(1, i / (RAMP_S * rate), (out.length - i) / (RAMP_S * rate));
    out[i] = Math.sin(2 * Math.PI * (LOW * t + ((HIGH - LOW) * t * t) / (2 * SWEEP_S))) * edge;
  }
  return out;
}

/** The sound that says `data`, one sample after the other. */
export function toSound(data: Uint8Array, rate: number): Float32Array<ArrayBuffer> {
  if (!data.length || data.length > SOUND_MAX) throw new RangeError('too much to say');
  const said = [
    ...protect(Uint8Array.of(data.length, data.length ^ 0xff), HEAD_PARITY),
    ...protect(data, PARITY),
  ];
  const out = new Float32Array(Math.ceil((lengthOf(data.length) + PAUSE_S) * rate));
  const first = sweep(rate);
  for (let i = 0; i < first.length; i++) out[i] = first[i]! * 0.8;
  for (let s = 0; s * 3 < said.length; s++) {
    const from = Math.round((firstAt + s * SYMBOL_S) * rate);
    const n = Math.round(SYMBOL_S * rate);
    for (let v = 0; v < VOICES; v++) {
      const b = said[s * 3 + (v >> 1)] ?? 0;
      const w = (2 * Math.PI * toneOf(s, v, v & 1 ? b & 15 : b >> 4)) / rate;
      // Phases that keep the six from peaking together.
      const phase = (Math.PI * v * v) / VOICES;
      for (let i = 0; i < n; i++) {
        const edge = Math.min(1, i / (RAMP_S * rate), (n - i) / (RAMP_S * rate));
        out[from + i]! += Math.sin(w * i + phase) * edge * 0.16;
      }
    }
  }
  return out;
}

/** Three notes that say to people that the loudspeaker works. A code is not in them. */
export function testSound(rate: number): Float32Array<ArrayBuffer> {
  const notes = [523.25, 659.25, 783.99];
  const each = 0.3;
  const out = new Float32Array(Math.round(notes.length * each * rate));
  const n = Math.round(each * rate);
  for (const [k, f] of notes.entries())
    for (let i = 0; i < n; i++)
      out[k * n + i] =
        Math.sin((2 * Math.PI * f * i) / rate) *
        0.6 *
        Math.min(1, i / (RAMP_S * rate), (n - i) / (0.2 * rate));
  return out;
}

export const SILENT_DB = -100;
/** How loud it is, against the loudest there can be (0): a quiet room is about -60, a voice beside it -25. */
export function decibels(samples: Float32Array): number {
  let sum = 0;
  for (const x of samples) sum += x * x;
  return Math.max(SILENT_DB, 10 * Math.log10(sum / Math.max(1, samples.length) + 1e-12));
}

/** In place; `re.length` is a power of two. */
function fft(re: Float64Array, im: Float64Array, back = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i >= j) continue;
    [re[i], re[j]] = [re[j]!, re[i]!];
    [im[i], im[j]] = [im[j]!, im[i]!];
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = ((back ? 2 : -2) * Math.PI) / len;
    const cos = Float64Array.from({ length: len / 2 }, (_, k) => Math.cos(a * k));
    const sin = Float64Array.from({ length: len / 2 }, (_, k) => Math.sin(a * k));
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const p = i + k;
        const q = p + len / 2;
        const r = re[q]! * cos[k]! - im[q]! * sin[k]!;
        const m = re[q]! * sin[k]! + im[q]! * cos[k]!;
        re[q] = re[p]! - r;
        im[q] = im[p]! - m;
        re[p]! += r;
        im[p]! += m;
      }
  }
}

/** How like the sweep something has to be to be looked at: noise is not, and what only seems so has no header. */
const LIKE = 0.12;

/** Listens: takes the microphone's samples as they come, and says what it made out. */
export class SoundReader {
  private rate: number;
  private onData: (data: Uint8Array) => void;
  private held: Float32Array;
  /** Samples in `held`, and how many went by before the first of them. */
  private n = 0;
  private gone = 0;
  /** Up to here (in samples since the beginning) sweeps were looked for. */
  private looked = 0;
  private begun?: { at: number; length?: number };
  private size: number;
  private sweepRe: Float64Array;
  private sweepIm: Float64Array;
  private sweepLength: number;
  private sweepPower = 0;

  constructor(rate: number, onData: (data: Uint8Array) => void) {
    this.rate = rate;
    this.onData = onData;
    this.held = new Float32Array(Math.ceil((lengthOf(SOUND_MAX) + 2) * rate));
    const s = sweep(rate);
    this.sweepLength = s.length;
    this.size = 2 ** Math.ceil(Math.log2(s.length * 2.5));
    this.sweepRe = new Float64Array(this.size);
    this.sweepIm = new Float64Array(this.size);
    this.sweepRe.set(s);
    for (const x of s) this.sweepPower += x * x;
    fft(this.sweepRe, this.sweepIm);
  }

  /** Something has begun, and is not over. */
  get hearing(): boolean {
    return this.begun?.length !== undefined;
  }

  push(chunk: Float32Array): void {
    if (chunk.length > this.held.length / 2) {
      for (let i = 0; i < chunk.length; i += 4096) this.push(chunk.subarray(i, i + 4096));
      return;
    }
    if (this.n + chunk.length > this.held.length) {
      const drop = Math.min(this.n, Math.max(chunk.length, this.held.length >> 2));
      this.held.copyWithin(0, drop, this.n);
      this.n -= drop;
      this.gone += drop;
    }
    this.held.set(chunk, this.n);
    this.n += chunk.length;
    while (this.step());
  }

  /** False: more has to be heard first. */
  private step(): boolean {
    const end = this.gone + this.n;
    if (!this.begun) {
      this.looked = Math.max(this.looked, this.gone);
      if (end - this.looked < this.size) return false;
      const at = this.find(this.looked);
      const room = this.size - this.sweepLength;
      // One at the very end of what was looked at may still be getting stronger: seen again from nearer.
      if (at !== undefined && at - this.looked > room * 0.9) this.looked = at - Math.round(room * 0.1);
      else if (at !== undefined) this.begun = { at };
      else this.looked += room;
      return true;
    }
    const { at, length } = this.begun;
    if (at < this.gone) return this.over(at);
    const need = length === undefined ? firstAt + SYMBOL_S * symbolsOf(HEAD) : lengthOf(length);
    if (end < at + need * this.rate) return false;
    if (length === undefined) {
      const h = mend(this.bytes(at, 0, HEAD), HEAD_PARITY);
      const said = h && h[1] === (h[0]! ^ 0xff) && h[0]! > 0 && h[0]! <= SOUND_MAX ? h[0] : undefined;
      if (said === undefined) return this.over(at);
      this.begun = { at, length: said };
      return true;
    }
    const data = mend(this.bytes(at, symbolsOf(HEAD), length + PARITY), PARITY);
    if (data) {
      this.over(at + Math.round((need - SWEEP_S) * this.rate));
      this.onData(data);
      return true;
    }
    return this.over(at);
  }

  private over(at: number): true {
    this.begun = undefined;
    this.looked = Math.max(this.looked, at + Math.round(SWEEP_S * this.rate * 0.5));
    return true;
  }

  /** Where a sweep begins in what follows `from`: compared with all of it at once, and only in the tones that are used. */
  private find(from: number): number | undefined {
    const { size } = this;
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    re.set(this.held.subarray(from - this.gone, from - this.gone + size));
    fft(re, im);
    const lo = Math.floor((LOW / this.rate) * size);
    const hi = Math.ceil((HIGH / this.rate) * size);
    const bandRe = new Float64Array(size);
    const bandIm = new Float64Array(size);
    const outRe = new Float64Array(size);
    const outIm = new Float64Array(size);
    for (let k = lo; k <= hi; k++) {
      bandRe[k] = 2 * re[k]!;
      bandIm[k] = 2 * im[k]!;
      const a = this.sweepRe[k]!;
      const b = this.sweepIm[k]!;
      outRe[k] = 2 * (re[k]! * a + im[k]! * b);
      outIm[k] = 2 * (im[k]! * a - re[k]! * b);
    }
    fft(bandRe, bandIm, true);
    fft(outRe, outIm, true);
    // Both came out `size` times too large, and the wave's outline has twice its power.
    let power = 0;
    const p = (i: number) => (bandRe[i]! ** 2 + bandIm[i]! ** 2) / size / size / 2;
    for (let i = 0; i < this.sweepLength; i++) power += p(i);
    let best = LIKE;
    let at: number | undefined;
    for (let i = 0; i + this.sweepLength < size; i++) {
      const like =
        Math.hypot(outRe[i]!, outIm[i]!) / size / Math.sqrt(Math.max(power, 1e-9) * this.sweepPower);
      if (like > best) {
        best = like;
        at = i;
      }
      power += p(i + this.sweepLength) - p(i);
    }
    return at === undefined ? undefined : from + at;
  }

  /** `count` bytes from symbol `first` on, as well as they can be made out. */
  private bytes(at: number, first: number, count: number): Uint8Array {
    const symbols = symbolsOf(count);
    const tones = VOICES * VALUES;
    const heard = Array.from({ length: symbols }, (_, s) => this.tones(at, first + s));
    // How strong each tone is over all of it: one that a hum or an instrument holds, or that the room swallows, is no more
    // than the others.
    const usual = Float64Array.from(
      { length: tones },
      (_, t) => heard.reduce((sum, h) => sum + h[t]!, 0) / symbols,
    );
    const floor = usual.reduce((a, b) => a + b, 0) / tones / 20 + 1e-12;
    const out = new Uint8Array(count);
    for (let s = 0; s < symbols; s++)
      for (let v = 0; v < VOICES; v++) {
        const n = first + s;
        let best = -1;
        let value = 0;
        for (let x = 0; x < VALUES; x++) {
          const t = ((v + n) % VOICES) * VALUES + ((x + n * 5) % VALUES);
          const e = symbols < 8 ? heard[s]![t]! : heard[s]![t]! / (usual[t]! + floor);
          if (e > best) {
            best = e;
            value = x;
          }
        }
        const i = s * 3 + (v >> 1);
        if (i < count) out[i]! |= v & 1 ? value : value << 4;
      }
    return out;
  }

  /** How strong each of the tones is in a symbol. */
  private tones(at: number, symbol: number): Float64Array {
    const from = Math.round(at - this.gone + (firstAt + symbol * SYMBOL_S + SKIP_S) * this.rate);
    const n = Math.round((SYMBOL_S - SKIP_S - RAMP_S) * this.rate);
    const out = new Float64Array(VOICES * VALUES);
    for (let t = 0; t < out.length; t++) {
      const c = 2 * Math.cos((2 * Math.PI * (LOW + STEP * (t + 0.5))) / this.rate);
      let a = 0;
      let b = 0;
      for (let i = 0; i < n; i++) {
        const edge = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n);
        const x = (this.held[from + i] ?? 0) * edge + c * a - b;
        b = a;
        a = x;
      }
      out[t] = a * a + b * b - c * a * b;
    }
    return out;
  }
}
