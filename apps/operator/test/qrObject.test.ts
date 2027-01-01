/** A QR code on a slide (views/editor/ops/qr.ts): what it draws, what it says, and that nothing makes it unreadable. */
import { QR_MAX_BYTES, qrMatrix } from '@ordo/client/qr.ts';
import { type Presentation, SlideObject } from '@ordo/domain';
import { PATH_DATA_LIMITS, parsePathData, pathDataPoints } from '@ordo/domain/pathdata.ts';
import { sanitizeObject } from '@ordo/importers/sanitize.ts';
import { clampObject } from '@ordo/renderer';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { linkAreas } from '../src/lib/linkAreas.ts';
import { effectsTarget } from '../src/views/editor/effects.ts';
import { objectName } from '../src/views/editor/objectName.ts';
import { transformGroup, transformMember } from '../src/views/editor/ops/group.ts';
import { isQr, newQr, qrRefusal, qrTextOf, withQr } from '../src/views/editor/ops/qr.ts';
import { canChangeShape, canFlip, newPresetShape, withPreset } from '../src/views/editor/ops/shapes.ts';
import { withAspect } from '../src/views/editor/GroupPanel.tsx';
import { painted } from '../src/views/editor/textCommands.ts';

const jsQR: typeof import('../../../packages/client/node_modules/jsqr/dist/index.js').default = createRequire(
  new URL('../../../packages/client/src/scan.ts', import.meta.url),
)('jsqr');

const LONGEST = `https://${'a'.repeat(50)}.org/${'b7'.repeat(90)}`.slice(0, QR_MAX_BYTES);

/** The object's own path, filled even-odd at the middle of every module, as grey pixels of `k` to a module. */
function pixels(o: SlideObject, k = 4) {
  if (o.type !== 'shape' || !o.decor) throw new Error('no code');
  const { w, parts } = o.decor;
  const path = parsePathData(parts[1]!.d);
  const edges: [x: number, top: number, end: number][] = [];
  let at = 0;
  let from = [0, 0];
  let first = from;
  for (const c of path.cmds) {
    const to = c === 'Z' ? first : path.pts.slice(at, (at += 2));
    if (c === 'M') first = to;
    else if (from[0] === to[0]) edges.push([to[0]!, Math.min(from[1]!, to[1]!), Math.max(from[1]!, to[1]!)]);
    from = to;
  }
  const data = new Uint8ClampedArray(w * k * w * k * 4).fill(255);
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const inside = edges.filter(([ex, a, b]) => ex <= x && a <= y && y < b).length % 2 === 1;
      if (inside)
        for (let j = 0; j < k; j++)
          data.fill(0, ((y * k + j) * w * k + x * k) * 4, ((y * k + j) * w * k + (x + 1) * k) * 4);
    }
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { data, side: w * k };
}
const read = (o: SlideObject) => {
  const { data, side } = pixels(o);
  return jsQR(data, side, side)?.data;
};

describe('a QR code on a slide', () => {
  it('draws the code of its link, for a short one and the longest', () => {
    expect(new TextEncoder().encode(LONGEST)).toHaveLength(QR_MAX_BYTES);
    for (const text of ['https://church.org/give', LONGEST, 'Żółć 教会']) {
      const o = newQr(text);
      expect(o.qr).toBe(text);
      expect(o.decor!.w).toBe(qrMatrix(text).length + 8);
      expect(read(o), text).toBe(text);
    }
  });

  it('fits what one drawn path may hold, at every size of code', () => {
    for (let n = 10; n <= QR_MAX_BYTES; n += 7) {
      const o = newQr('x3Kq9/Zp'.repeat(30).slice(0, n));
      const { d } = o.decor!.parts[1]!;
      const points = pathDataPoints(parsePathData(d));
      expect(d.length).toBeLessThan(40_000);
      expect(points).toBeGreaterThan(50);
      expect(points).toBeLessThanOrEqual(PATH_DATA_LIMITS.points);
    }
  });

  it('is stored, sanitised as a paste is, and drawn by the render clamp as it was made', () => {
    const o = newQr(LONGEST);
    expect(SlideObject.parse(JSON.parse(JSON.stringify(o)))).toEqual(o);
    const pasted = sanitizeObject(o);
    expect(pasted).toMatchObject({ qr: o.qr, alt: o.alt, box: o.box });
    expect(read(pasted)).toBe(LONGEST);
    const drawn = clampObject(o);
    expect(drawn && read(drawn)).toBe(LONGEST);
    // A build without the field, and one that finds it broken, still draw the code.
    const { qr: _qr, ...old } = o;
    expect(read(SlideObject.parse(old))).toBe(LONGEST);
    expect(SlideObject.parse({ ...o, qr: 7 })).toEqual({ ...old });
  });

  it('gives a bare address its https, and takes any other words as they are', () => {
    expect(qrTextOf('  church.org/give ')).toBe('https://church.org/give');
    expect(qrTextOf('give.church.org')).toBe('https://give.church.org');
    for (const s of ['http://church.org', 'mailto:a@b.org', 'WIFI:S:Guests;;', 'See you Sunday', 'John 3:16'])
      expect(qrTextOf(s)).toBe(s);
  });

  it('says why there is no code', () => {
    expect(qrRefusal('  ')).toMatch(/Paste or type a link/);
    expect(qrRefusal('a'.repeat(QR_MAX_BYTES))).toBeUndefined();
    expect(qrRefusal('a'.repeat(QR_MAX_BYTES + 1))).toMatch(/too long/);
    // Counted as it is stored: with the https it gets, and in bytes.
    expect(qrRefusal(`a.org/${'b'.repeat(QR_MAX_BYTES - 6)}`)).toMatch(/too long/);
    expect(qrRefusal('é'.repeat(120))).toMatch(/too long/);
  });

  it('opens another link in its place; a description someone wrote stays', () => {
    const o = { ...newQr('church.org/a'), box: { x: 7, y: 8, w: 200, h: 200, rotation: 15 } };
    expect(o.alt).toBe('QR code for church.org/a');
    const n = withQr(o, 'church.org/b');
    expect(isQr(n) && n.qr).toBe('https://church.org/b');
    expect(n).toMatchObject({ id: o.id, box: o.box, alt: 'QR code for church.org/b' });
    expect(read(n)).toBe('https://church.org/b');
    expect(withQr({ ...o, alt: 'Give here' }, 'church.org/b').alt).toBe('Give here');
    expect(withQr(o, 'https://church.org/a')).toBe(o);
    expect(withQr(o, '')).toBe(o);
  });

  it('stays square however it is resized', () => {
    const o = newQr('church.org');
    const wide = transformMember(o, { ...o.box }, { ...o.box, w: o.box.w * 2 });
    expect(wide.w).toBe(wide.h);
    expect(withAspect(o.box, { ...o.box, w: 300 })).toMatchObject({ w: 300, h: 300 });
    const other = newPresetShape('star5', { cx: 300, cy: 300 }, { r: 1, g: 2, b: 3, a: 1 });
    const p = {
      sections: [{ id: 's', slides: [{ id: 'a', objects: [other, o] }] }],
    } as unknown as Presentation;
    const q = transformGroup(
      p,
      'a',
      [other.id, o.id],
      { x: 0, y: 0, w: 1000, h: 1000, rotation: 0 },
      { x: 0, y: 0, w: 500, h: 900, rotation: 0 },
    );
    const box = q.sections[0]!.slides[0]!.objects[1]!.box;
    expect(box.w).toBe(box.h);
  });

  it('takes no other shape, flip, effect or look', () => {
    const o = newQr('church.org');
    expect(canChangeShape(o)).toBe(false);
    expect(withPreset(o, 'star5')).toBe(o);
    expect(canFlip(o)).toBe(false);
    expect(effectsTarget(o)).toBeUndefined();
    const red = newPresetShape('star5', { cx: 300, cy: 300 }, { r: 255, g: 0, b: 0, a: 0.5 });
    expect(painted(o, { from: { ...red, opacity: 0.3 } })).toBe(o);
    expect(objectName(o)).toBe('QR code');
  });

  it('is a link in a shared deck, when it opens an address, and none while presenting', () => {
    const at = (text: string, codes?: boolean) => linkAreas({ objects: [newQr(text)] }, codes);
    expect(at('church.org', true)).toMatchObject([{ link: 'https://church.org/', w: 480, h: 480 }]);
    expect(at('church.org')).toEqual([]);
    expect(at('javascript:alert(1)', true)).toEqual([]);
    expect(at('slide:abc', true)).toEqual([]);
    expect(at('See you Sunday', true)).toEqual([]);
  });
});
