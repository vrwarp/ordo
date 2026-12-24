/**
 * 0.16.0 HD-2 (review tests-1): TABLE_VERT_ON in the key row's sig and the pool's key task. It ships on in 0.16.0
 * (owner 2026-12-21T08:40Z), so it follows WARP_BOX_ON's default-on pattern: a slide with a turned table cell carries
 * `tableVert` in its sig marks while on (the default), and the pool's key task computes the key `drawnPart` gives
 * with the switch it is given, off included. Injected, never edited.
 */
import type { Slide, TableData } from '@ordo/domain';
import { DEFAULT_LYRIC_STYLE } from '@ordo/domain';
import { pictureSource, prerenderKey } from '@ordo/domain/prerender.ts';
import { describe, expect, it } from 'vitest';
import { sigMarks } from '../src/prerenderkeys.ts';
import { prerenderKeysTask } from '../src/slidetasks.ts';

const table = (vert?: 'vert' | 'eaVert'): TableData => ({
  cols: [100, 100],
  rows: [40],
  cells: [{ text: 'Total', ...(vert ? { style: 0 } : {}) }, { text: 'b' }],
  base: DEFAULT_LYRIC_STYLE,
  ...(vert ? { styles: [{ vert }] } : {}),
});
const slide = (id: string, t: TableData): Slide =>
  ({
    id,
    objects: [
      {
        id: 'tb',
        type: 'shape',
        box: { x: 100, y: 100, w: 200, h: 40, rotation: 0 },
        shape: 'rect',
        opacity: 1,
        radius: 0,
        table: t,
      },
    ],
  }) as unknown as Slide;

describe('the key row and TABLE_VERT_ON (HD-2)', () => {
  it('a slide with a turned table cell carries the tableVert mark only while the switch is on', () => {
    const s = slide('v', table('vert'));
    expect(sigMarks(s, {}).drawn).toContain('tableVert');
    expect(sigMarks(s, { tableVert: true }).drawn).toContain('tableVert');
    expect(sigMarks(s, { tableVert: false }).drawn ?? []).not.toContain('tableVert');
    expect(sigMarks(slide('e', table('eaVert')), { tableVert: true }).drawn ?? []).not.toContain('tableVert');
  });
  it("the pool's key task keys with the switch it is given", () => {
    const s = slide('v', table('vert'));
    const run = (o: { tableVert?: false }) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o }).keys[0];
    const key = (tableVert: boolean) =>
      prerenderKey(pictureSource(s, [], { mediaFile: () => undefined, fonts: [], tableVert }));
    // The build's (on in 0.16.0), then off (injected): 0.15.0's horizontal drawing has a key of its own.
    expect(run({})).toMatchObject({ key: key(true) });
    expect(run({ tableVert: false })).toMatchObject({ key: key(false) });
    expect(key(true)).not.toBe(key(false));
  });
});
