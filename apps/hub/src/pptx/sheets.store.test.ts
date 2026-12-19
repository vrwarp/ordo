/** 0.16.0 HD-3: sheet placeholders resolved (made) or their members put back; none left dangling. */
import type { ImageObject, SlideObject } from '@ordo/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { danglingSheets, resolveSheets, type SlideSheet } from './sheets.ts';

const box = { x: 0, y: 0, w: 10, h: 10, rotation: 0 };
const img = (id: string, mediaId: string): ImageObject =>
  ({ id, type: 'image', box, mediaId, fit: 'stretch', opacity: 1, radius: 0 }) as ImageObject;
const text = (id: string) => ({ id, type: 'text', box, text: id, style: {} }) as unknown as SlideObject;

describe('resolveSheets', () => {
  const composite: SlideSheet = {
    id: 'pptxmedia:sheet1',
    uses: ['c'],
    objects: [img('m1', 'pptxmedia:a'), img('m2', 'pptxmedia:b')],
  };
  const slide: SlideObject[] = [text('t0'), img('c', 'pptxmedia:sheet1'), text('t1')];
  it('a made sheet: its media id in place of the placeholder', () => {
    const out = resolveSheets(slide, [composite], new Map([['pptxmedia:sheet1', 'MEDIA']]));
    expect(out.map((o) => (o.type === 'image' ? o.mediaId : o.id))).toEqual(['t0', 'MEDIA', 't1']);
    expect(danglingSheets(out)).toEqual([]);
  });
  it('a sheet not made: its members back in its place, in z-order', () => {
    const out = resolveSheets(slide, [composite], new Map());
    expect(out.map((o) => o.id)).toEqual(['t0', 'm1', 'm2', 't1']);
    expect(danglingSheets(out)).toEqual([]);
  });
  it('an atlas not made: each object gets its own picture back (same ids)', () => {
    const atlas: SlideSheet = {
      id: 'pptxmedia:sheet2',
      uses: ['a1', 'a2'],
      objects: [img('a1', 'pptxmedia:p1'), img('a2', 'pptxmedia:p2')],
    };
    const out = resolveSheets(
      [img('a1', 'pptxmedia:sheet2'), text('t'), img('a2', 'pptxmedia:sheet2')],
      [atlas],
      new Map(),
    );
    expect(danglingSheets(out)).toEqual([]);
    expect(out.filter((o) => o.type === 'image').map((o) => (o as ImageObject).mediaId)).toEqual([
      'pptxmedia:p1',
      'pptxmedia:p2',
    ]);
  });
  it('invariant: whatever is made, no placeholder is left', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }), (madeFlags) => {
        const sheets: SlideSheet[] = madeFlags.map((_, i) => ({
          id: `pptxmedia:sheet${i}`,
          uses: [`s${i}`],
          objects: [img(`m${i}`, `pptxmedia:p${i}`)],
        }));
        const objs = sheets.map((s, i) => img(`s${i}`, s.id));
        const made = new Map(sheets.filter((_, i) => madeFlags[i]).map((s) => [s.id, `M${s.id}`]));
        expect(danglingSheets(resolveSheets(objs, sheets, made))).toEqual([]);
      }),
    );
  });
});
