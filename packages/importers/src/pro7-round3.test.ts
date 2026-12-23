import { describe, expect, it } from 'vitest';
import { importPro7 } from './index.ts';
import { pro7Type } from './proto.ts';

const enc = new TextEncoder();
const uuid = (s: string) => ({ string: s });

function rtf(text: string, opts: { fs?: number } = {}): Uint8Array {
  const body = text
    .split('\n')
    .map((l) =>
      l.replace(/[\\{}]/g, (c) => `\\${c}`).replace(/[^ -~\n]/g, (c) => `\\uc0\\u${c.charCodeAt(0)} `),
    )
    .join('\\\n');
  return enc.encode(
    `{\\rtf1\\ansi\\ansicpg1252\\cocoartf2639\n{\\fonttbl\\f0\\fnil\\fcharset0 HelveticaNeue;}\n` +
      `{\\colortbl;\\red255\\green255\\blue255;}\n` +
      `\\pard\\pardeftab1680\\partightenfactor0\n\n\\f0\\fs${opts.fs ?? 120} \\cf1 ${body}}`,
  );
}

function encodePresentation(obj: Record<string, unknown>): Uint8Array {
  const T = pro7Type('rv.data.Presentation');
  const err = T.verify(T.fromObject(obj));
  if (err) throw new Error(err);
  return T.encode(T.fromObject(obj)).finish();
}

describe('ProPresenter 7 Round 3A Cocoa Baseline Calibrations', () => {
  describe('text under a textLineMask sits on the baselines of its face', () => {
    it('moves middle-aligned text down and the mask to the glyph box', () => {
      // Helvetica Neue at 60 px: 57 above the baseline, 13 below. Centred, that is 4 px lower than ordo's
      // 0.8 and 0.2 of the size; the glyph box is 2 px lower than ordo's 72 px line.
      const cue = {
        uuid: uuid('CUE-MASK-1'),
        isEnabled: true,
        actions: [
          {
            uuid: uuid('ACT-M1'),
            type: 'ACTION_TYPE_PRESENTATION_SLIDE',
            isEnabled: true,
            slide: {
              presentation: {
                baseSlide: {
                  size: { width: 1920, height: 1080 },
                  elements: [
                    {
                      element: {
                        uuid: uuid('EL-MASK-MID'),
                        bounds: { origin: { x: 100, y: 100 }, size: { width: 800, height: 300 } },
                        fill: { enable: true, color: { red: 1, green: 1, blue: 1, alpha: 1 } },
                        textLineMask: {
                          enabled: true,
                          maskStyle: 'LINE_MASK_STYLE_LINE_WIDTH',
                          heightOffset: 10,
                        },
                        text: {
                          rtfData: rtf('Masked Line Middle', { fs: 120 }),
                          verticalAlignment: 'VERTICAL_ALIGNMENT_MIDDLE',
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      };

      const doc = encodePresentation({ uuid: uuid('P-M1'), name: 'MaskMid1', cues: [cue] });
      const res = importPro7(new Map([['Library/MaskMid1.pro', doc]]));
      const textObj = res.presentations[0]!.sections[0]!.slides[0]!.objects[0]!;
      expect(textObj.type).toBe('text');
      if (textObj.type === 'text') {
        expect(textObj.style.fontSizePx).toBe(60);
        expect(textObj.style.valign).toBe('middle');
        expect(textObj.style.insets).toEqual({ l: 0, t: 8, r: 0, b: 0 });
        expect(textObj.style.lineMask?.vOffsetPx).toBe(-4);
        expect(textObj.style.lineMask?.heightOffsetPx).toBe(8);
      }
    });

    it('preserves explicit verticalOffset and adds the shift to it', () => {
      // At 50 px: 48 above, 11 below, so 3.5 px lower; the mask's own offset is 10.
      const cue = {
        uuid: uuid('CUE-MASK-2'),
        isEnabled: true,
        actions: [
          {
            uuid: uuid('ACT-M2'),
            type: 'ACTION_TYPE_PRESENTATION_SLIDE',
            isEnabled: true,
            slide: {
              presentation: {
                baseSlide: {
                  size: { width: 1920, height: 1080 },
                  elements: [
                    {
                      element: {
                        uuid: uuid('EL-MASK-EXP'),
                        bounds: { origin: { x: 100, y: 100 }, size: { width: 800, height: 300 } },
                        fill: { enable: true, color: { red: 1, green: 1, blue: 1, alpha: 1 } },
                        textLineMask: {
                          enabled: true,
                          maskStyle: 'LINE_MASK_STYLE_MAX_LINE_WIDTH',
                          verticalOffset: 10,
                        },
                        text: {
                          rtfData: rtf('Explicit Offset Text', { fs: 100 }),
                          verticalAlignment: 'VERTICAL_ALIGNMENT_MIDDLE',
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      };

      const doc = encodePresentation({ uuid: uuid('P-M2'), name: 'MaskMid2', cues: [cue] });
      const res = importPro7(new Map([['Library/MaskMid2.pro', doc]]));
      const textObj = res.presentations[0]!.sections[0]!.slides[0]!.objects[0]!;
      expect(textObj.type).toBe('text');
      if (textObj.type === 'text') {
        expect(textObj.style.fontSizePx).toBe(50);
        expect(textObj.style.insets?.t).toBe(7);
        expect(textObj.style.lineMask?.vOffsetPx).toBe(6.5);
      }
    });

    it('top-aligned text moves by the shift once, less half the line gap', () => {
      const cue = {
        uuid: uuid('CUE-MASK-TOP'),
        isEnabled: true,
        actions: [
          {
            uuid: uuid('ACT-MT'),
            type: 'ACTION_TYPE_PRESENTATION_SLIDE',
            isEnabled: true,
            slide: {
              presentation: {
                baseSlide: {
                  size: { width: 1920, height: 1080 },
                  elements: [
                    {
                      element: {
                        uuid: uuid('EL-MASK-TOP'),
                        bounds: { origin: { x: 100, y: 100 }, size: { width: 800, height: 300 } },
                        fill: { enable: true, color: { red: 1, green: 1, blue: 1, alpha: 1 } },
                        textLineMask: {
                          enabled: true,
                          maskStyle: 'LINE_MASK_STYLE_FULL_WIDTH',
                          verticalOffset: 5,
                        },
                        text: {
                          rtfData: rtf('Top Masked Text', { fs: 120 }),
                          verticalAlignment: 'VERTICAL_ALIGNMENT_TOP',
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      };

      const doc = encodePresentation({ uuid: uuid('P-MT'), name: 'MaskTop', cues: [cue] });
      const res = importPro7(new Map([['Library/MaskTop.pro', doc]]));
      const textObj = res.presentations[0]!.sections[0]!.slides[0]!.objects[0]!;
      expect(textObj.type).toBe('text');
      if (textObj.type === 'text') {
        expect(textObj.style.valign).toBe('top');
        expect(textObj.style.insets?.t).toBe(3);
        expect(textObj.style.lineMask?.vOffsetPx).toBe(1);
      }
    });
  });

  describe('middle-aligned text that shrinks to fit', () => {
    it('shifts a single line and keeps the whole height of the box to fit into', () => {
      // Helvetica Neue at 80 px: 76 above the baseline, 17 below, so 5.5 px lower. The inset would cost
      // fitting height; the box grows by it instead.
      const cue = {
        uuid: uuid('CUE-FIT-1'),
        isEnabled: true,
        actions: [
          {
            uuid: uuid('ACT-F1'),
            type: 'ACTION_TYPE_PRESENTATION_SLIDE',
            isEnabled: true,
            slide: {
              presentation: {
                baseSlide: {
                  size: { width: 1920, height: 1080 },
                  elements: [
                    {
                      element: {
                        uuid: uuid('EL-FIT-1'),
                        bounds: { origin: { x: 100, y: 100 }, size: { width: 1000, height: 200 } },
                        text: {
                          rtfData: rtf('Single Line Countdown', { fs: 160 }),
                          scaleBehavior: 'SCALE_BEHAVIOR_SCALE_FONT_DOWN',
                          verticalAlignment: 'VERTICAL_ALIGNMENT_MIDDLE',
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      };

      const doc = encodePresentation({ uuid: uuid('P-F1'), name: 'Fit1', cues: [cue] });
      const res = importPro7(new Map([['Library/Fit1.pro', doc]]));
      const textObj = res.presentations[0]!.sections[0]!.slides[0]!.objects[0]!;
      expect(textObj.type).toBe('text');
      if (textObj.type === 'text') {
        expect(textObj.style.autofit).toBe('shrink');
        expect(textObj.style.valign).toBe('middle');
        expect(textObj.style.insets?.t).toBe(5.5);
        expect(textObj.box.h).toBe(205.5);
      }
    });

    it('shifts several lines alike', () => {
      const cue = {
        uuid: uuid('CUE-FIT-MULTI'),
        isEnabled: true,
        actions: [
          {
            uuid: uuid('ACT-FM'),
            type: 'ACTION_TYPE_PRESENTATION_SLIDE',
            isEnabled: true,
            slide: {
              presentation: {
                baseSlide: {
                  size: { width: 1920, height: 1080 },
                  elements: [
                    {
                      element: {
                        uuid: uuid('EL-FIT-M'),
                        bounds: { origin: { x: 100, y: 100 }, size: { width: 1000, height: 200 } },
                        text: {
                          rtfData: rtf('Line One\nLine Two', { fs: 160 }),
                          scaleBehavior: 'SCALE_BEHAVIOR_SCALE_FONT_DOWN',
                          verticalAlignment: 'VERTICAL_ALIGNMENT_MIDDLE',
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      };

      const doc = encodePresentation({ uuid: uuid('P-FM'), name: 'FitMulti', cues: [cue] });
      const res = importPro7(new Map([['Library/FitMulti.pro', doc]]));
      const textObj = res.presentations[0]!.sections[0]!.slides[0]!.objects[0]!;
      expect(textObj.type).toBe('text');
      if (textObj.type === 'text') {
        expect(textObj.style.insets?.t).toBe(5.5);
      }
    });

    it('shifts text as tall as its box alike', () => {
      // At 90 px: 86 above, 19 below, so 6.5 px lower.
      const cue = {
        uuid: uuid('CUE-FIT-H'),
        isEnabled: true,
        actions: [
          {
            uuid: uuid('ACT-FH'),
            type: 'ACTION_TYPE_PRESENTATION_SLIDE',
            isEnabled: true,
            slide: {
              presentation: {
                baseSlide: {
                  size: { width: 1920, height: 1080 },
                  elements: [
                    {
                      element: {
                        uuid: uuid('EL-FIT-H'),
                        bounds: { origin: { x: 100, y: 100 }, size: { width: 1000, height: 100 } },
                        text: {
                          rtfData: rtf('Height Constrained Single Line', { fs: 180 }),
                          scaleBehavior: 'SCALE_BEHAVIOR_SCALE_FONT_DOWN',
                          verticalAlignment: 'VERTICAL_ALIGNMENT_MIDDLE',
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      };

      const doc = encodePresentation({ uuid: uuid('P-FH'), name: 'FitHeight', cues: [cue] });
      const res = importPro7(new Map([['Library/FitHeight.pro', doc]]));
      const textObj = res.presentations[0]!.sections[0]!.slides[0]!.objects[0]!;
      expect(textObj.type).toBe('text');
      if (textObj.type === 'text') {
        expect(textObj.style.insets?.t).toBe(6.5);
        expect(textObj.box.h).toBe(106.5);
      }
    });
  });
});
