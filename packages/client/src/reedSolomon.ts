/**
 * Reed-Solomon over bytes: `parity` more of them mend any `parity / 2` that arrive wrong, wherever they are. For what is
 * said by sound (`sound.ts`), where a cough or a chord takes some with it.
 */
function powers(): Uint8Array {
  const out = new Uint8Array(512);
  for (let i = 0, x = 1; i < 255; i++) {
    out[i] = x;
    out[i + 255] = x;
    x <<= 1;
    if (x & 256) x ^= 0x11d;
  }
  return out;
}
const EXP = powers();
const LOG = Uint8Array.from({ length: 256 }, (_, x) => (x ? EXP.indexOf(x) : 0));
const mul = (a: number, b: number): number => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);
const over = (a: number, b: number): number => (a ? EXP[LOG[a]! + 255 - LOG[b]!]! : 0);

function generator(parity: number): number[] {
  let g = [1];
  for (let i = 0; i < parity; i++) {
    const next = [...g, 0];
    for (let j = 0; j < g.length; j++) next[j + 1]! ^= mul(g[j]!, EXP[i]!);
    g = next;
  }
  return g;
}

/** `data` and its parity. At most 255 bytes together. */
export function protect(data: Uint8Array, parity: number): Uint8Array {
  const g = generator(parity);
  const out = new Uint8Array(data.length + parity);
  out.set(data);
  for (let i = 0; i < data.length; i++) {
    const c = out[i]!;
    if (c) for (let j = 1; j < g.length; j++) out[i + j]! ^= mul(g[j]!, c);
  }
  out.set(data);
  return out;
}

/** The sums that are all zero for bytes nothing is wrong with. */
function sums(b: Uint8Array, parity: number): number[] {
  return Array.from({ length: parity }, (_, i) => {
    let s = 0;
    for (const x of b) s = mul(s, EXP[i]!) ^ x;
    return s;
  });
}

/** The data, mended; undefined: too much of it is wrong. */
export function mend(got: Uint8Array, parity: number): Uint8Array | undefined {
  const n = got.length;
  const s = sums(got, parity);
  const data = (b: Uint8Array) => b.slice(0, n - parity);
  if (s.every((x) => !x)) return data(got);

  // Berlekamp-Massey: which bytes are wrong, as the roots of `where` (lowest power first).
  let where = [1];
  let before = [1];
  let count = 0;
  let gap = 1;
  let last = 1;
  for (let i = 0; i < parity; i++) {
    let d = s[i]!;
    for (let j = 1; j <= count; j++) d ^= mul(where[j] ?? 0, s[i - j]!);
    if (!d) {
      gap++;
      continue;
    }
    const f = over(d, last);
    const next = where.slice();
    for (let j = 0; j < before.length; j++) next[j + gap] = (next[j + gap] ?? 0) ^ mul(f, before[j]!);
    for (let j = 0; j < next.length; j++) next[j] ??= 0;
    if (2 * count <= i) {
      before = where;
      count = i + 1 - count;
      last = d;
      gap = 1;
    } else gap++;
    where = next;
  }
  if (count > parity / 2) return undefined;

  // Forney: by how much each of them is.
  const by = Array.from({ length: count }, (_, i) => {
    let v = 0;
    for (let j = 0; j <= i; j++) v ^= mul(s[i - j]!, where[j] ?? 0);
    return v;
  });
  const out = got.slice();
  let found = 0;
  for (let p = 0; p < n; p++) {
    const inv = EXP[(255 - p) % 255]!;
    let z = 0;
    for (let j = where.length - 1; j >= 0; j--) z = mul(z, inv) ^ where[j]!;
    if (z) continue;
    found++;
    let top = 0;
    for (let j = by.length - 1; j >= 0; j--) top = mul(top, inv) ^ by[j]!;
    let slope = 0;
    for (let j = 1; j < where.length; j += 2) slope ^= mul(where[j]!, EXP[(LOG[inv]! * (j - 1)) % 255]!);
    if (!slope) return undefined;
    out[n - 1 - p]! ^= mul(EXP[p]!, over(top, slope));
  }
  return found === count && sums(out, parity).every((x) => !x) ? data(out) : undefined;
}
