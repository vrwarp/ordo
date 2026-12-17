import type { Slide, SlideObject, TextWarpPreset } from '@ordo/domain';
import type { BenchCase } from './index.ts';

/*
 * Raster bench slides of the WordArt warp painter (B3, spec-b3-wordart §10, deepen round 2): three titles of about 40
 * characters on an envelope warp (Wave 1), a path warp (Arch Up) and a two-arc envelope (Inflate), drawn warm (each
 * title's picture made ahead, one a turn, as the outputs' prepare step makes them: `text/warp.ts` "Pictures"), against
 * the same slide with the warps left out. bench/raster.ts pairs them by name ('(wordart vs flat: <pair>' and '(flat vs
 * wordart: <pair>') and --check fails when the warped slide's p95 at a size passes twice the flat one's (spec §10: the
 * warm draw at most 2x the same slide unwarped), or a picture's turn passes the 50 ms task.
 */
const WHITE = { r: 255, g: 255, b: 255, a: 1 };

function title(id: string, text: string, y: number, warp?: TextWarpPreset): SlideObject {
  return {
    id,
    type: 'text',
    box: { x: 160, y, w: 1600, h: 280, rotation: 0 },
    text,
    style: {
      fontFamily: 'Bench',
      fontWeight: 700,
      fontStyle: 'normal',
      fontSizePx: 96,
      color: WHITE,
      align: 'center',
      valign: 'middle',
      lineHeight: 1.1,
      letterSpacing: 0,
      transform: 'none',
      padding: 0,
    },
    opacity: 1,
    ...(warp ? { warp: { preset: warp } } : {}),
  } as SlideObject;
}

const TITLES: readonly [string, TextWarpPreset][] = [
  ['Amazing grace, how sweet the sound it is', 'textWave1'],
  ['How great Thou art, how great Thou art!!', 'textArchUp'],
  ['Alleluia, alleluia, give thanks to God', 'textInflate'],
];

function slide(id: string, warped: boolean): Slide {
  return {
    id,
    objects: TITLES.map(([text, preset], i) =>
      title(`t${i}`, text, 60 + i * 330, warped ? preset : undefined),
    ),
  };
}

export const WORDART_BENCH_CASES: readonly BenchCase[] = [
  ['WordArt (wordart vs flat: three titles)', slide('wordart-bent', true)],
  ['WordArt (flat vs wordart: three titles)', slide('wordart-flat', false)],
  // C2 track M (M-13): the three titles as a B2 composite's live set over a full-window picture target, GOne to
  // unprepared: bench/raster.ts --check holds the GO's longest task (a picture turn or the copying draw turn) to the
  // 50 ms task at its p95 at both sizes (0.14.0 drew them directly in one turn: 52-61 ms p95 at 3840).
  ['WordArt composite (composite go: three titles over a picture)', slide('wordart-go', true), { go: true }],
  // C3 X2b: the same titles drawn from their glyph outlines (raster.page.ts injects the outline painter for a case
  // named ', outlines'), held to the same 2x of the flat slide.
  ['WordArt, outlines (wordart vs flat: three titles outlined)', slide('wordart-bent-outlines', true)],
  ['WordArt, outlines (flat vs wordart: three titles outlined)', slide('wordart-flat-outlines', false)],
];
