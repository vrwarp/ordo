/** SVG path data in the five absolute commands a stored shape knows (`pathdata.ts`): M, L, C, Q and Z. */
import { cleanPathData } from '@ordo/domain';

const ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** An elliptical arc as curves of at most a quarter turn each (SVG 1.1 F.6). */
function arc(
  x1: number,
  y1: number,
  [rx0, ry0, turn, large, sweep, x2, y2]: number[] & { length: 7 },
): number[][] {
  let rx = Math.abs(rx0!);
  let ry = Math.abs(ry0!);
  if (!rx || !ry || (x1 === x2 && y1 === y2)) return [[x1, y1, x2!, y2!, x2!, y2!]];
  const p = (turn! * Math.PI) / 180;
  const [cos, sin] = [Math.cos(p), Math.sin(p)];
  const dx = (x1 - x2!) / 2;
  const dy = (y1 - y2!) / 2;
  const a = cos * dx + sin * dy;
  const b = -sin * dx + cos * dy;
  const grow = (a / rx) ** 2 + (b / ry) ** 2;
  if (grow > 1) {
    rx *= Math.sqrt(grow);
    ry *= Math.sqrt(grow);
  }
  const under = rx * rx * b * b + ry * ry * a * a;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - under) / under));
  const ca = (k * rx * b) / ry;
  const cb = (-k * ry * a) / rx;
  const cx = cos * ca - sin * cb + (x1 + x2!) / 2;
  const cy = sin * ca + cos * cb + (y1 + y2!) / 2;
  const from = Math.atan2((b - cb) / ry, (a - ca) / rx);
  let by = Math.atan2((-b - cb) / ry, (-a - ca) / rx) - from;
  if (sweep && by < 0) by += 2 * Math.PI;
  if (!sweep && by > 0) by -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(by) / (Math.PI / 2) - 1e-9));
  const d = by / n;
  const t = (4 / 3) * Math.tan(d / 4);
  const at = (u: number, v: number) => [cx + cos * rx * u - sin * ry * v, cy + sin * rx * u + cos * ry * v];
  return Array.from({ length: n }, (_, i) => {
    const [s, e] = [from + i * d, from + (i + 1) * d];
    return [
      ...at(Math.cos(s) - t * Math.sin(s), Math.sin(s) + t * Math.cos(s)),
      ...at(Math.cos(e) + t * Math.sin(e), Math.sin(e) - t * Math.cos(e)),
      ...at(Math.cos(e), Math.sin(e)),
    ];
  });
}

/** Undefined: it cannot be read. */
export function plainPath(d: string): string | undefined {
  const tokens = d.match(/[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? [];
  const out: string[] = [];
  const n = (v: number) => String(Math.round(v * 100) / 100);
  const put = (c: string, v: readonly number[] = []) => out.push(v.length ? `${c} ${v.map(n).join(' ')}` : c);
  let [x, y, sx, sy] = [0, 0, 0, 0];
  let back: { c: string; x: number; y: number } | undefined;
  let i = 0;
  let cmd = '';
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i]!)) cmd = tokens[i++]!;
    else if (!cmd) return undefined;
    const C = cmd.toUpperCase();
    const size = ARITY[C];
    if (size === undefined) return undefined;
    const v: number[] = [];
    while (v.length < size) {
      let s = tokens[i++];
      // The two flags of an arc may be written without anything between them: "0 01-10 5".
      if (C === 'A' && (v.length === 3 || v.length === 4) && s && /^[01]\S/.test(s)) {
        tokens.splice(i, 0, s.slice(1));
        s = s[0]!;
      }
      if (s === undefined || /^[a-zA-Z]$/.test(s)) return undefined;
      v.push(Number(s));
    }
    const rel = cmd !== C;
    const at = (k: number) => v[k]! + (rel ? (k % 2 ? y : x) : 0);
    const was = back;
    back = undefined;
    switch (C) {
      case 'M':
      case 'L':
        [x, y] = [at(0), at(1)];
        if (C === 'M') [sx, sy] = [x, y];
        put(C, [x, y]);
        // More pairs after a move are lines.
        if (C === 'M') cmd = rel ? 'l' : 'L';
        break;
      case 'H':
        x = v[0]! + (rel ? x : 0);
        put('L', [x, y]);
        break;
      case 'V':
        y = v[0]! + (rel ? y : 0);
        put('L', [x, y]);
        break;
      case 'C':
      case 'S': {
        const p =
          C === 'C'
            ? [0, 1, 2, 3, 4, 5].map(at)
            : [
                was?.c === 'C' ? 2 * x - was.x : x,
                was?.c === 'C' ? 2 * y - was.y : y,
                ...[0, 1, 2, 3].map(at),
              ];
        put('C', p);
        back = { c: 'C', x: p[2]!, y: p[3]! };
        [x, y] = [p[4]!, p[5]!];
        break;
      }
      case 'Q':
      case 'T': {
        const p =
          C === 'Q'
            ? [0, 1, 2, 3].map(at)
            : [was?.c === 'Q' ? 2 * x - was.x : x, was?.c === 'Q' ? 2 * y - was.y : y, at(0), at(1)];
        put('Q', p);
        back = { c: 'Q', x: p[0]!, y: p[1]! };
        [x, y] = [p[2]!, p[3]!];
        break;
      }
      case 'A': {
        const to = [v[5]! + (rel ? x : 0), v[6]! + (rel ? y : 0)];
        for (const c of arc(x, y, [...v.slice(0, 5), ...to] as number[] & { length: 7 })) put('C', c);
        [x, y] = to as [number, number];
        break;
      }
      case 'Z':
        put('Z');
        [x, y] = [sx, sy];
        cmd = '';
        break;
    }
  }
  const plain = out.join(' ');
  return plain.startsWith('M') && plain.length <= 40_000 && cleanPathData(plain) ? plain : undefined;
}
