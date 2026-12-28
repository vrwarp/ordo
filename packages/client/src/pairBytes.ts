import type { PairCode } from './pairCode.ts';

/**
 * A pair code as bytes, for the sound (`sound.ts`), where each of them takes time: half as long as the text. The same code
 * comes out again, but for addresses past `AT_MAX`.
 */
const VERSION = 1;
const AT_MAX = 3;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const V4 = 0;
const V6 = 1;
const MDNS = 2;

/** Base64 of either kind, as its length and six bits a letter. */
function putText(out: number[], text: string): void {
  out.push(text.length);
  let held = 0;
  let bits = 0;
  for (const c of text.replace(/-/g, '+').replace(/_/g, '/')) {
    held = (held << 6) | ALPHABET.indexOf(c);
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    out.push((held >> bits) & 255);
  }
  if (bits) out.push((held << (8 - bits)) & 255);
}

class Reader {
  private at = 0;
  private b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }
  get done(): boolean {
    return this.at >= this.b.length;
  }
  byte(): number {
    const x = this.b[this.at++];
    if (x === undefined) throw new RangeError('short');
    return x;
  }
  bytes(n: number): number[] {
    return Array.from({ length: n }, () => this.byte());
  }
  text(url = false): string {
    const n = this.byte();
    let held = 0;
    let bits = 0;
    let out = '';
    while (out.length < n) {
      if (bits < 6) {
        held = ((held << 8) | this.byte()) & 0xffff;
        bits += 8;
      }
      bits -= 6;
      out += ALPHABET[(held >> bits) & 63];
    }
    return url ? out.replace(/\+/g, '-').replace(/\//g, '_') : out;
  }
}

/** The sixteen bytes of an IPv6 address; undefined: it is none that can be sent. */
function v6(host: string): number[] | undefined {
  const [head = '', tail] = host.split('::');
  const words = (s: string | undefined) => (s ? s.split(':').map((w) => Number.parseInt(w, 16)) : []);
  const a = words(head);
  const b = words(tail);
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill(0), ...b];
  if (all.length !== 8 || !all.every((w) => w >= 0 && w <= 0xffff)) return undefined;
  return all.flatMap((w) => [w >> 8, w & 255]);
}

function address(at: string): number[] | undefined {
  const cut = at.lastIndexOf(':');
  const host = at.slice(0, cut);
  const port = Number(at.slice(cut + 1));
  const tail = [port >> 8, port & 255];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return [V4, ...host.split('.').map(Number), ...tail];
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(host))
    return [
      MDNS,
      ...host
        .replace(/-/g, '')
        .match(/../g)!
        .map((h) => Number.parseInt(h, 16)),
      ...tail,
    ];
  const six = host.startsWith('[') ? v6(host.slice(1, -1)) : undefined;
  return six && [V6, ...six, ...tail];
}

export function packCode(c: PairCode): Uint8Array {
  const out = [VERSION];
  for (const t of [c.from, c.to ?? '', c.ufrag, c.pwd, c.print]) putText(out, t);
  const at = c.at.flatMap((x) => {
    const a = address(x);
    return a ? [a] : [];
  });
  for (const a of at.slice(0, AT_MAX)) out.push(...a);
  return Uint8Array.from(out);
}

/** Undefined: these are not the bytes of one. */
export function unpackCode(bytes: Uint8Array): PairCode | undefined {
  try {
    const r = new Reader(bytes);
    if (r.byte() !== VERSION) return undefined;
    const from = r.text(true);
    const to = r.text();
    const ufrag = r.text();
    const pwd = r.text();
    const print = r.text(true);
    const at: string[] = [];
    while (!r.done) {
      const kind = r.byte();
      if (kind > MDNS) return undefined;
      const host = r.bytes(kind === V4 ? 4 : 16);
      const port = r.byte() * 256 + r.byte();
      const hex = host.map((b) => b.toString(16).padStart(2, '0')).join('');
      at.push(
        kind === V4
          ? `${host.join('.')}:${port}`
          : kind === MDNS
            ? `${hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')}:${port}`
            : `[${hex.match(/.{4}/g)!.join(':')}]:${port}`,
      );
    }
    return at.length ? { from, ...(to ? { to } : {}), ufrag, pwd, print, at } : undefined;
  } catch {
    return undefined;
  }
}
