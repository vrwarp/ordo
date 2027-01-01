import { QR_MAX_BYTES, QR_QUIET, qrMatrix } from '@ordo/client/qr.ts';
import { type DecorData, newId, type Rgba, type ShapeObject, type SlideObject } from '@ordo/domain';

/*
 * A QR code on a slide: one shape whose `decor` is the code, a white square and over it the dark modules as one path,
 * so it is drawn (never a picture), always black on white with its quiet zone, and has no fill, outline or effect to
 * change. `ShapeObject.qr` keeps the text it opens, for changing it later; a build that does not know the field still
 * draws the code.
 */

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
/** A new code's side: a quarter of the slide's width, read from across a room. */
export const QR_SIDE = 480;

export type QrObject = ShapeObject & { qr: string };
export const isQr = (o: SlideObject | undefined): o is QrObject => o?.type === 'shape' && !!o.qr;

/** What is put in the code for what was typed: "church.org/give" gets the https:// a phone needs to open it. */
export function qrTextOf(typed: string): string {
  const s = typed.trim();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(s) ? `https://${s}` : s;
}

/** Why `typed` makes no code, in words; nothing when it does. */
export function qrRefusal(typed: string): string | undefined {
  const s = qrTextOf(typed);
  if (!s) return 'Paste or type a link first.';
  return new TextEncoder().encode(s).length > QR_MAX_BYTES
    ? `This is too long for a QR code, which holds ${QR_MAX_BYTES} letters at most. Use a shorter link.`
    : undefined;
}

/** What the code opens, short: "church.org/give". */
export function qrShort(text: string): string {
  const s = text
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/\/$/, '')
    .replace(/\s+/g, ' ');
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}
const altOf = (text: string) => `QR code for ${qrShort(text)}`;

/**
 * The outline of the dark modules as one path, inside the quiet zone: modules that touch are one area, so no seam shows
 * between them at any size. Runs of a side are one line.
 */
export function qrOutline(m: readonly (readonly boolean[])[]): string {
  const n = m.length;
  const dark = (x: number, y: number) => m[y]?.[x] === true;
  const at = (x: number, y: number) => y * (n + 1) + x;
  // Each side of a dark module beside a light one, clockwise: from a corner, in a direction (0 right, 1 down, 2 left, 3 up).
  const from = new Map<number, number[]>();
  const side = (x: number, y: number, dir: number) => {
    const k = at(x, y);
    const list = from.get(k);
    if (list) list.push(dir);
    else from.set(k, [dir]);
  };
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (!dark(x, y)) continue;
      if (!dark(x, y - 1)) side(x, y, 0);
      if (!dark(x + 1, y)) side(x + 1, y, 1);
      if (!dark(x, y + 1)) side(x + 1, y + 1, 2);
      if (!dark(x - 1, y)) side(x, y + 1, 3);
    }
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  let d = '';
  for (const [k, dirs] of from)
    while (dirs.length) {
      const x0 = k % (n + 1);
      const y0 = Math.floor(k / (n + 1));
      let x = x0;
      let y = y0;
      let dir = dirs.pop()!;
      const first = dir;
      const corners: string[] = [];
      for (;;) {
        x += DX[dir]!;
        y += DY[dir]!;
        if (x === x0 && y === y0) break;
        const next = from.get(at(x, y))!;
        // Where two modules meet at a corner only, round the one whose side this is.
        const right = (dir + 1) % 4;
        const turn = next.includes(right) ? right : next[0]!;
        next.splice(next.indexOf(turn), 1);
        if (turn !== dir) corners.push(`${x + QR_QUIET} ${y + QR_QUIET}`);
        dir = turn;
      }
      // Begun in the middle of a side: its start is no corner.
      if (dir !== first) corners.push(`${x0 + QR_QUIET} ${y0 + QR_QUIET}`);
      d += `M${corners.join('L')}Z`;
    }
  return d;
}

function decorOf(text: string): DecorData {
  const m = qrMatrix(text);
  const side = m.length + 2 * QR_QUIET;
  return {
    w: side,
    h: side,
    paints: [{ fill: WHITE }, { fill: BLACK }],
    parts: [
      { d: `M0 0L${side} 0L${side} ${side}L0 ${side}Z`, p: 0, s: 1 },
      { d: qrOutline(m), p: 1, s: 1 },
    ],
  };
}

/** A QR code of `typed` (`qrRefusal` says whether there is one), centred on the slide. */
export function newQr(typed: string): QrObject {
  const qr = qrTextOf(typed);
  return {
    id: newId(),
    type: 'shape',
    box: { x: (1920 - QR_SIDE) / 2, y: (1080 - QR_SIDE) / 2, w: QR_SIDE, h: QR_SIDE, rotation: 0 },
    shape: 'rect',
    fill: WHITE,
    opacity: 1,
    radius: 0,
    decor: decorOf(qr),
    qr,
    alt: altOf(qr),
  };
}

/** `o` opening `typed`, in its place and size; a description someone wrote stays. */
export function withQr(o: SlideObject, typed: string): SlideObject {
  const qr = qrTextOf(typed);
  if (!isQr(o) || o.locked || o.qr === qr || qrRefusal(typed)) return o;
  const own = o.alt !== undefined && o.alt !== altOf(o.qr);
  return { ...o, qr, decor: decorOf(qr), ...(own ? {} : { alt: altOf(qr) }) };
}
