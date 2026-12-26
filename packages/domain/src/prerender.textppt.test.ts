import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { drawnPart, pictureSource, prerenderKey } from './prerender.ts';
import type { Slide, TextObject } from './schemas.ts';

/** `TEXT_PPT_ON`: only an imported text with a raised run, small capitals, a blank bullet or shrinking mixed sizes is drawn otherwise, and only it keys anew. */
const text = (extra: Partial<TextObject>, pptText = true): Slide => ({
  id: 's',
  objects: [
    {
      id: 't',
      type: 'text',
      box: { x: 0, y: 0, w: 400, h: 300, rotation: 0 },
      text: '17 For God',
      style: { ...DEFAULT_LYRIC_STYLE, lineModel: 'office', ...(pptText ? { pptText: true } : {}) },
      opacity: 1,
      ...extra,
    },
  ],
});
const key = (s: Slide, textPpt?: boolean) =>
  prerenderKey(
    pictureSource(s, [], {
      mediaFile: () => undefined,
      fonts: [],
      ...(textPpt === undefined ? {} : { textPpt }),
    }),
  );
const raised = { runs: [{ start: 0, end: 2, baseline: 0.3 }] };

describe('the picture key and TEXT_PPT_ON', () => {
  it('keys raised text and blank bullets of an imported text anew', () => {
    const small = { runs: [{ start: 3, end: 6, caps: 'small' }] };
    const style = { ...DEFAULT_LYRIC_STYLE, lineModel: 'office', pptText: true, autofit: 'shrink' } as const;
    const mixed = { style, runs: [{ start: 3, end: 6, sizeScale: 0.8 }] };
    for (const extra of [
      raised,
      small,
      mixed,
      { paras: [{ bullet: { char: ' ' } }] },
    ] as Partial<TextObject>[]) {
      expect(key(text(extra), true)).not.toBe(key(text(extra), false));
      expect(key(text(extra))).toBe(key(text(extra), true));
      expect(drawnPart(text(extra), [], {}).objects[0]).toMatchObject({ textPpt: 1 });
    }
  });

  it('keeps every other key', () => {
    const plain = [
      text({}),
      text({ paras: [null, { bullet: { char: '•' } }] }),
      text(raised, false),
      text({ runs: [{ start: 3, end: 6, sizeScale: 0.8 }] }),
    ];
    for (const s of plain) expect(key(s, true)).toBe(key(s, false));
  });
});
