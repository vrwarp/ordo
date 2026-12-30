/** Colors of a part, with their changes, and shadows, as CSS. */
import { firstChild, num, type XNode } from '@ordo/pptx-scene/xml.ts';
import { EMU_PER_PT, type Master, type PartCtx, type TextShadow } from './types.ts';

export function shadowOf(
  sh: XNode | undefined,
  part: PartCtx,
  phColorFrom: XNode | undefined,
): TextShadow | undefined {
  if (!sh) return undefined;
  const dist = (num(sh.attrs.dist) ?? 0) / EMU_PER_PT;
  const dir = ((num(sh.attrs.dir) ?? 0) / 60_000) * (Math.PI / 180);
  const blur = (num(sh.attrs.blurRad) ?? 0) / EMU_PER_PT;
  const color = colorOf(sh, part, phColorFrom) ?? 'rgba(0,0,0,1)';
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return { dx: r2(dist * Math.cos(dir)), dy: r2(dist * Math.sin(dir)), blur: r2(blur), color };
}

const PRESET: Record<string, string> = {
  black: '000000',
  white: 'FFFFFF',
  gray: '808080',
  red: 'FF0000',
  green: '008000',
  blue: '0000FF',
  yellow: 'FFFF00',
};

const COLORS = ['a:srgbClr', 'a:schemeClr', 'a:prstClr', 'a:sysClr', 'a:scrgbClr'] as const;
/**
 * Colours worked out, by colour element and master: a theme's effect colour is shared by every shape that
 * refers to it, and its modifiers are read once.
 */
const colorCache = new WeakMap<XNode, Map<Master | undefined, string | undefined>>();

/** The CSS colour of the first colour child of `n` (srgb, scheme, preset, system), modifiers applied. */
export function colorOf(n: XNode | undefined, part: PartCtx, phColorFrom?: XNode): string | undefined {
  const c = firstChild(n, COLORS);
  if (!c) return undefined;
  if (c.name === 'a:schemeClr' && c.attrs.val === 'phClr')
    return phColorFrom ? colorOf(phColorFrom, part) : undefined;
  let byMaster = colorCache.get(c);
  if (!byMaster) {
    byMaster = new Map();
    colorCache.set(c, byMaster);
  }
  if (!byMaster.has(part.master)) byMaster.set(part.master, colorValue(c, part.master));
  return byMaster.get(part.master);
}

function colorValue(c: XNode, master: Master | undefined): string | undefined {
  let hex: string | undefined;
  if (c.name === 'a:srgbClr') hex = c.attrs.val;
  else if (c.name === 'a:sysClr') hex = c.attrs.lastClr;
  else if (c.name === 'a:prstClr') hex = PRESET[c.attrs.val ?? ''];
  else if (c.name === 'a:scrgbClr') {
    const ch = (v?: string) => Math.round(Math.max(0, Math.min(1, (num(v) ?? 0) / 100_000)) * 255);
    hex = [c.attrs.r, c.attrs.g, c.attrs.b].map((v) => ch(v).toString(16).padStart(2, '0')).join('');
  } else {
    const val = c.attrs.val ?? '';
    const mapped = master?.clrMap[val] ?? val;
    hex = master?.theme.colors[mapped];
  }
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return undefined;
  let [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex!.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
  let alpha = 1;
  for (const m of c.children) {
    const v = (num(m.attrs.val) ?? 100_000) / 100_000;
    if (m.name === 'a:alpha') alpha = v;
    else if (m.name === 'a:shade') [r, g, b] = [r * v, g * v, b * v];
    else if (m.name === 'a:tint')
      [r, g, b] = [r + (1 - r) * (1 - v), g + (1 - g) * (1 - v), b + (1 - b) * (1 - v)];
    else if (m.name === 'a:lumMod' || m.name === 'a:lumOff') {
      const [h, s, l] = rgbToHsl(r, g, b);
      const l2 = m.name === 'a:lumMod' ? l * v : l + v;
      [r, g, b] = hslToRgb(h, s, Math.max(0, Math.min(1, l2)));
    }
  }
  const to255 = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255);
  return `rgba(${to255(r)},${to255(g)},${to255(b)},${Math.round(alpha * 1000) / 1000})`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}
