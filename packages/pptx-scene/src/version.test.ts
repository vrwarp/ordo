/**
 * The converter's version and held-back fields (version.ts; the B2-B5 plan §2.4): every combination of the three
 * converter switches has its own version, so Re-import's version compare rebuilds a slide stored under any other
 * combination; all off is 3, the version 0.13.0 stores; B5's picture effects are held back while their switch is
 * off. The switches are injected, never edited.
 */
import { PptxNativeSource } from '@ordo/domain';
import { CHART_PPT_ON } from '@ordo/domain/chartPpt.ts';
import { CHART_ON } from '@ordo/domain/charts.ts';
import { CHART_AXIS_READ_ON, CHART_LINE_STYLE_ON } from '@ordo/domain/fx016.ts';
import { PPT_TEXT_ON, GAP_OF_LINE_ON } from '@ordo/domain/officeAscent.ts';
import { PICTURE_FX_ON } from '@ordo/domain/pictureFx.ts';
import { PICTURE_SHADOW_ON } from '@ordo/domain/pictureShadow.ts';
import { SONG_TOOLS_ON } from '@ordo/domain/songtools.ts';
import {
  BG_FILL_WINDOW_ON,
  OWN_STYLE_FIRST_ON,
  PLACEHOLDER_NO_DEFAULT_TEXT_ON,
  STORED_FIT_HOLD_ON,
  METAFILE_ON,
  OLE_PREVIEW_ON,
  SVG_BLIP_ON,
  SYMBOL_RUNS_ON,
} from '@ordo/domain/pptxWeb016.ts';
import { TABLE_VERT_ON } from '@ordo/domain/tableVert.ts';
import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { describe, expect, it } from 'vitest';
import { ALL_M9_FIELDS } from './emit-ctx.ts';
import {
  CONVERTER_SWITCHES,
  CONVERTER_VERSION,
  converterVersion,
  heldBack,
  M9_HELD_BACK,
  M9_WRITES,
  PPTX_SHEETS,
  VERSION_BIT_BG_FILL_WINDOW,
  VERSION_BIT_FIT_HOLD,
  VERSION_BIT_PPT_TEXT,
  VERSION_BIT_GAP_OF_LINE,
  VERSION_BIT_BUILDS,
  VERSION_BIT_OLE_PREVIEW,
  VERSION_BIT_OWN_STYLE_FIRST,
  VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT,
  VERSION_BIT_SHEETS,
  VERSION_BIT_SVG_BLIP,
  VERSION_BIT_SYMBOL_RUNS,
  VERSION_BIT_TABLE_VERT,
} from './version.ts';

const BOOLS = [false, true] as const;

describe('converterVersion', () => {
  it('gives each of the thirty-two switch combinations its own version; all off is 3', () => {
    const seen = new Map<number, string>();
    for (const wordart of BOOLS)
      for (const songTools of BOOLS)
        for (const pictureFx of BOOLS)
          for (const pictureShadow of BOOLS)
            for (const charts of BOOLS) {
              const v = converterVersion({ wordart, songTools, pictureFx, pictureShadow, charts });
              const name = JSON.stringify({ wordart, songTools, pictureFx, pictureShadow, charts });
              expect(seen.get(v), `${name} has the version of ${seen.get(v)}`).toBeUndefined();
              seen.set(v, name);
              expect(v).toBeGreaterThanOrEqual(3);
            }
    expect(seen.size).toBe(32);
    const off = { wordart: false, songTools: false, pictureFx: false, pictureShadow: false, charts: false };
    expect(converterVersion(off)).toBe(3);
    // 0.14.0's version (WordArt, song tools and picture effects on) while the picture shadow switch is off.
    expect(converterVersion({ ...off, wordart: true, songTools: true, pictureFx: true })).toBe(10);
    expect(
      converterVersion({ ...off, wordart: true, songTools: true, pictureFx: true, pictureShadow: true }),
    ).toBe(18);
    // Track K: charts add 16 (off is the version of before, byte for byte).
    expect(
      converterVersion({
        wordart: true,
        songTools: true,
        pictureFx: true,
        pictureShadow: true,
        charts: true,
      }),
    ).toBe(34);
  });

  it('requires the picture shadow and chart switches (no default)', () => {
    // @ts-expect-error pictureShadow is required
    expect(converterVersion({ wordart: false, songTools: false, pictureFx: false, charts: false })).toBe(3);
    const noCharts = { wordart: false, songTools: false, pictureFx: false, pictureShadow: false };
    // @ts-expect-error charts is required
    expect(converterVersion(noCharts)).toBe(3);
  });

  it('CONVERTER_VERSION is the version of the switches as they are', () => {
    expect(CONVERTER_VERSION).toBe(
      converterVersion({
        wordart: WORDART_ON,
        songTools: SONG_TOOLS_ON,
        pictureFx: PICTURE_FX_ON,
        pictureShadow: PICTURE_SHADOW_ON,
        charts: CHART_ON,
        tableVert: TABLE_VERT_ON,
        sheets: PPTX_SHEETS,
        ownStyleFirst: OWN_STYLE_FIRST_ON,
        placeholderNoDefaultText: PLACEHOLDER_NO_DEFAULT_TEXT_ON,
        bgFillWindow: BG_FILL_WINDOW_ON,
        symbolRuns: SYMBOL_RUNS_ON,
        svgBlip: SVG_BLIP_ON,
        fitHold: STORED_FIT_HOLD_ON,
        chartLineStyle: CHART_LINE_STYLE_ON,
        chartAxisRead: CHART_AXIS_READ_ON,
        pptText: PPT_TEXT_ON,
        gapOfLine: GAP_OF_LINE_ON,
        olePreview: OLE_PREVIEW_ON,
        builds: true,
        chartPpt: CHART_PPT_ON,
        turnedText: true,
        smartArtLayout: true,
        metafile: METAFILE_ON,
      }),
    );
  });
});

describe('held-back M9 fields', () => {
  it("holds back a picture's reflection and inner shadow while picture effects are off, nothing when on", () => {
    for (const wordart of BOOLS) {
      const fx = (f: string) => f === 'picInnerShadow' || f === 'picReflection';
      expect([...heldBack({ wordart, pictureFx: false, pictureShadow: false })].filter(fx).sort()).toEqual([
        'picInnerShadow',
        'picReflection',
      ]);
      expect([...heldBack({ wordart, pictureFx: true, pictureShadow: false })].filter(fx)).toEqual([]);
    }
  });

  it("holds back a picture's outer shadow and soft edge while the picture shadow switch is off, nothing when on", () => {
    for (const wordart of BOOLS)
      for (const pictureFx of BOOLS) {
        const sh = (f: string) => f === 'picShadow' || f === 'picSoftEdge';
        expect([...heldBack({ wordart, pictureFx, pictureShadow: false })].filter(sh).sort()).toEqual([
          'picShadow',
          'picSoftEdge',
        ]);
        expect([...heldBack({ wordart, pictureFx, pictureShadow: true })].filter(sh)).toEqual([]);
      }
  });

  it("holds back a text's warp while WordArt is off, nothing when on", () => {
    for (const pictureFx of BOOLS) {
      expect(heldBack({ wordart: false, pictureFx, pictureShadow: true }).has('warp')).toBe(true);
      expect(heldBack({ wordart: true, pictureFx, pictureShadow: true }).has('warp')).toBe(false);
    }
    expect([...heldBack({ wordart: true, pictureFx: true, pictureShadow: true })]).toEqual([]);
  });

  it("never holds back 'chart': off, the chart switch gates the read, not the field list (0.14.0's list)", () => {
    for (const wordart of BOOLS)
      for (const pictureFx of BOOLS)
        for (const pictureShadow of BOOLS)
          expect(heldBack({ wordart, pictureFx, pictureShadow }).has('chart')).toBe(false);
    expect(M9_WRITES.has('chart')).toBe(true);
  });

  it('M9_WRITES is every field but the held-back ones, as the switch is', () => {
    expect([...M9_HELD_BACK].sort()).toEqual(
      [
        ...heldBack({ wordart: WORDART_ON, pictureFx: PICTURE_FX_ON, pictureShadow: PICTURE_SHADOW_ON }),
      ].sort(),
    );
    for (const f of ALL_M9_FIELDS) expect(M9_WRITES.has(f), f).toBe(!M9_HELD_BACK.has(f));
  });
});

describe('0.16.0 converter bits (HD-2 tableVert, HD-3 sheets)', () => {
  const base = { wordart: true, songTools: true, pictureFx: true, pictureShadow: true, charts: true };
  it('all new switches off (or absent) keeps 0.15.0 version', () => {
    expect(converterVersion({ ...base, tableVert: false, sheets: false })).toBe(converterVersion(base));
  });
  it('every combination of all seven switches has its own version', () => {
    const seen = new Set<number>();
    for (let m = 0; m < 128; m++) {
      const f = {
        wordart: !!(m & 1),
        songTools: !!(m & 2),
        pictureFx: !!(m & 4),
        pictureShadow: !!(m & 8),
        charts: !!(m & 16),
        tableVert: !!(m & 32),
        sheets: !!(m & 64),
      };
      seen.add(converterVersion(f));
    }
    expect(seen.size).toBe(128);
  });
  it('each bit comes only from its switch', () => {
    const off = { ...base, tableVert: false, sheets: false };
    expect(converterVersion({ ...off, tableVert: true }) - converterVersion(off)).toBe(
      VERSION_BIT_TABLE_VERT,
    );
    expect(converterVersion({ ...off, sheets: true }) - converterVersion(off)).toBe(VERSION_BIT_SHEETS);
  });
  it('CONVERTER_VERSION with the 0.16.0 switches as they are', () => {
    expect(CONVERTER_VERSION).toBe(
      converterVersion({
        wordart: WORDART_ON,
        songTools: SONG_TOOLS_ON,
        pictureFx: PICTURE_FX_ON,
        pictureShadow: PICTURE_SHADOW_ON,
        charts: CHART_ON,
        tableVert: TABLE_VERT_ON,
        sheets: PPTX_SHEETS,
        ownStyleFirst: OWN_STYLE_FIRST_ON,
        placeholderNoDefaultText: PLACEHOLDER_NO_DEFAULT_TEXT_ON,
        bgFillWindow: BG_FILL_WINDOW_ON,
        symbolRuns: SYMBOL_RUNS_ON,
        svgBlip: SVG_BLIP_ON,
        fitHold: STORED_FIT_HOLD_ON,
        chartLineStyle: CHART_LINE_STYLE_ON,
        chartAxisRead: CHART_AXIS_READ_ON,
        pptText: PPT_TEXT_ON,
        gapOfLine: GAP_OF_LINE_ON,
        olePreview: OLE_PREVIEW_ON,
        builds: true,
        chartPpt: CHART_PPT_ON,
        turnedText: true,
        smartArtLayout: true,
        metafile: METAFILE_ON,
      }),
    );
  });
});

describe('0.16.0 pptweb converter bits (N1 ownStyleFirst, N3 placeholderNoDefaultText)', () => {
  const off = {
    wordart: true,
    songTools: true,
    pictureFx: true,
    pictureShadow: true,
    charts: true,
    tableVert: false,
    sheets: false,
  };
  it('off (or absent) keeps the version of before', () => {
    expect(converterVersion({ ...off, ownStyleFirst: false, placeholderNoDefaultText: false })).toBe(
      converterVersion(off),
    );
  });
  it("each bit comes only from its switch and is no other switch's", () => {
    expect(converterVersion({ ...off, ownStyleFirst: true }) - converterVersion(off)).toBe(
      VERSION_BIT_OWN_STYLE_FIRST,
    );
    expect(converterVersion({ ...off, placeholderNoDefaultText: true }) - converterVersion(off)).toBe(
      VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT,
    );
    const bits = [1, 2, 4, 8, 16, VERSION_BIT_TABLE_VERT, VERSION_BIT_SHEETS];
    expect(bits).not.toContain(VERSION_BIT_OWN_STYLE_FIRST);
    expect(bits).not.toContain(VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT);
    expect(VERSION_BIT_OWN_STYLE_FIRST).not.toBe(VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT);
  });
  it('both switches are on (bug fixes)', () => {
    expect(OWN_STYLE_FIRST_ON).toBe(true);
    expect(PLACEHOLDER_NO_DEFAULT_TEXT_ON).toBe(true);
  });
});

describe('0.16.0 pptweb converter bit N2 (bgFillWindow)', () => {
  const off = {
    wordart: true,
    songTools: true,
    pictureFx: true,
    pictureShadow: true,
    charts: true,
    tableVert: false,
    sheets: false,
    ownStyleFirst: true,
    placeholderNoDefaultText: true,
  };
  it('off (or absent) keeps the version of before', () => {
    expect(converterVersion({ ...off, bgFillWindow: false })).toBe(converterVersion(off));
  });
  it("its bit comes only from its switch and is no other switch's", () => {
    expect(converterVersion({ ...off, bgFillWindow: true }) - converterVersion(off)).toBe(
      VERSION_BIT_BG_FILL_WINDOW,
    );
    const bits = [
      1,
      2,
      4,
      8,
      16,
      VERSION_BIT_TABLE_VERT,
      VERSION_BIT_SHEETS,
      VERSION_BIT_OWN_STYLE_FIRST,
      VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT,
    ];
    expect(bits).not.toContain(VERSION_BIT_BG_FILL_WINDOW);
    expect(bits.reduce((a, b) => a | b, 0) & VERSION_BIT_BG_FILL_WINDOW).toBe(0);
  });
  it('is on (a bug fix)', () => {
    expect(BG_FILL_WINDOW_ON).toBe(true);
  });
});

describe('0.16.0 pptweb converter bit N5 (symbolRuns)', () => {
  const off = {
    wordart: true,
    songTools: true,
    pictureFx: true,
    pictureShadow: true,
    charts: true,
    tableVert: false,
    sheets: false,
    ownStyleFirst: true,
    placeholderNoDefaultText: true,
    bgFillWindow: true,
  };
  it('off (or absent) keeps the version of before', () => {
    expect(converterVersion({ ...off, symbolRuns: false })).toBe(converterVersion(off));
  });
  it("its bit comes only from its switch and is no other switch's", () => {
    expect(converterVersion({ ...off, symbolRuns: true }) - converterVersion(off)).toBe(
      VERSION_BIT_SYMBOL_RUNS,
    );
    const bits = [
      1,
      2,
      4,
      8,
      16,
      VERSION_BIT_TABLE_VERT,
      VERSION_BIT_SHEETS,
      VERSION_BIT_OWN_STYLE_FIRST,
      VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT,
      VERSION_BIT_BG_FILL_WINDOW,
    ];
    expect(bits.reduce((a, b) => a | b, 0) & VERSION_BIT_SYMBOL_RUNS).toBe(0);
  });
  it('is on (a bug fix), and CONVERTER_VERSION carries it', () => {
    expect(SYMBOL_RUNS_ON).toBe(true);
    expect(CONVERTER_SWITCHES.symbolRuns).toBe(true);
    expect(converterVersion({ ...CONVERTER_SWITCHES, symbolRuns: false })).not.toBe(CONVERTER_VERSION);
  });
});

describe('0.16.0 pptweb converter bit N6 (svgBlip)', () => {
  const off = {
    wordart: true,
    songTools: true,
    pictureFx: true,
    pictureShadow: true,
    charts: true,
    tableVert: false,
    sheets: false,
    ownStyleFirst: true,
    placeholderNoDefaultText: true,
    bgFillWindow: true,
    symbolRuns: true,
  };
  it('off (or absent) keeps the version of before', () => {
    expect(converterVersion({ ...off, svgBlip: false })).toBe(converterVersion(off));
  });
  it("its bit comes only from its switch and is no other switch's", () => {
    expect(converterVersion({ ...off, svgBlip: true }) - converterVersion(off)).toBe(VERSION_BIT_SVG_BLIP);
    const bits = [
      1,
      2,
      4,
      8,
      16,
      VERSION_BIT_TABLE_VERT,
      VERSION_BIT_SHEETS,
      VERSION_BIT_OWN_STYLE_FIRST,
      VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT,
      VERSION_BIT_BG_FILL_WINDOW,
      VERSION_BIT_SYMBOL_RUNS,
    ];
    expect(bits.reduce((a, b) => a | b, 0) & VERSION_BIT_SVG_BLIP).toBe(0);
  });
  it('is on (a bug fix), and CONVERTER_VERSION carries it', () => {
    expect(SVG_BLIP_ON).toBe(true);
    expect(CONVERTER_SWITCHES.svgBlip).toBe(true);
    expect(converterVersion({ ...CONVERTER_SWITCHES, svgBlip: false })).not.toBe(CONVERTER_VERSION);
  });
});

describe('0.16.0 pptweb converter bit N4 (fitHold)', () => {
  const off = {
    wordart: true,
    songTools: true,
    pictureFx: true,
    pictureShadow: true,
    charts: true,
    tableVert: false,
    sheets: false,
    ownStyleFirst: true,
    placeholderNoDefaultText: true,
    bgFillWindow: true,
    symbolRuns: true,
    svgBlip: true,
  };
  it('off (or absent) keeps the version of before', () => {
    expect(converterVersion({ ...off, fitHold: false })).toBe(converterVersion(off));
  });
  it("its bit comes only from its switch and is no other switch's", () => {
    expect(converterVersion({ ...off, fitHold: true }) - converterVersion(off)).toBe(VERSION_BIT_FIT_HOLD);
    const bits = [
      1,
      2,
      4,
      8,
      16,
      VERSION_BIT_TABLE_VERT,
      VERSION_BIT_SHEETS,
      VERSION_BIT_OWN_STYLE_FIRST,
      VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT,
      VERSION_BIT_BG_FILL_WINDOW,
      VERSION_BIT_SYMBOL_RUNS,
      VERSION_BIT_SVG_BLIP,
    ];
    expect(bits.reduce((a, b) => a | b, 0) & VERSION_BIT_FIT_HOLD).toBe(0);
  });
  it("shares no bit with the chart track's switches (d/fx), so the tracks merge with one version per converter", () => {
    // The chart track's bits as its version.ts assigns them (CHART_LINE_STYLE_ON 4096, CHART_AXIS_READ_ON 8192).
    // They are not exported on this branch, so the numbers are written here; the merge brings the names.
    const chartTrack = 4096 | 8192;
    for (const bit of [
      VERSION_BIT_OWN_STYLE_FIRST,
      VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT,
      VERSION_BIT_BG_FILL_WINDOW,
      VERSION_BIT_SYMBOL_RUNS,
      VERSION_BIT_SVG_BLIP,
      VERSION_BIT_FIT_HOLD,
    ])
      expect(bit & chartTrack, `bit ${bit}`).toBe(0);
  });
  it('is on (owner decision), and CONVERTER_VERSION carries it', () => {
    expect(STORED_FIT_HOLD_ON).toBe(true);
    expect(CONVERTER_SWITCHES.fitHold).toBe(true);
    expect(converterVersion({ ...CONVERTER_SWITCHES, fitHold: false })).not.toBe(CONVERTER_VERSION);
  });
});

describe("the converter bits of PowerPoint's baselines and paragraph gaps", () => {
  const off = { wordart: true, songTools: true, pictureFx: true, pictureShadow: true, charts: true };
  it('each switch has a bit of its own, past every other', () => {
    const v = converterVersion(off);
    expect(converterVersion({ ...off, pptText: false, gapOfLine: false })).toBe(v);
    expect(converterVersion({ ...off, pptText: true }) - v).toBe(VERSION_BIT_PPT_TEXT);
    expect(converterVersion({ ...off, gapOfLine: true }) - v).toBe(VERSION_BIT_GAP_OF_LINE);
    expect(converterVersion({ ...off, olePreview: false })).toBe(v);
    expect(converterVersion({ ...off, olePreview: true }) - v).toBe(VERSION_BIT_OLE_PREVIEW);
    expect(VERSION_BIT_OLE_PREVIEW).toBe(2 * VERSION_BIT_GAP_OF_LINE);
    expect(converterVersion({ ...off, builds: true }) - v).toBe(VERSION_BIT_BUILDS);
    expect(VERSION_BIT_BUILDS).toBe(2 * VERSION_BIT_OLE_PREVIEW);
    expect(VERSION_BIT_PPT_TEXT).toBe(2 * VERSION_BIT_FIT_HOLD);
    expect(VERSION_BIT_GAP_OF_LINE).toBe(4 * VERSION_BIT_FIT_HOLD);
  });
});

describe('the switches past the nineteenth bit', () => {
  const names = [
    'wordart',
    'songTools',
    'pictureFx',
    'pictureShadow',
    'charts',
    'tableVert',
    'sheets',
    'ownStyleFirst',
    'placeholderNoDefaultText',
    'bgFillWindow',
    'symbolRuns',
    'svgBlip',
    'fitHold',
    'chartLineStyle',
    'chartAxisRead',
    'pptText',
    'gapOfLine',
    'olePreview',
    'builds',
    'chartPpt',
    'turnedText',
    'smartArtLayout',
    'metafile',
  ] as const;
  const of = (mask: number) =>
    converterVersion(
      Object.fromEntries(names.map((n, i) => [n, (mask & (1 << i)) !== 0])) as Parameters<
        typeof converterVersion
      >[0],
    );
  const all = 2 ** names.length - 1;

  it('every version fits the field it is stored in, in every build that may read the deck', () => {
    expect(PptxNativeSource.shape.version.parse(CONVERTER_VERSION)).toBe(CONVERTER_VERSION);
    for (let mask = 0; mask <= all; mask += 7) {
      const v = of(mask);
      if (!(v >= 3 && v <= 1_000_000)) expect.fail(`${mask}: ${v}`);
    }
    expect(of(all)).toBeLessThanOrEqual(1_000_000);
  });

  it('turning one or two switches either way always gives another version', () => {
    for (const mask of [
      all,
      all & ~(1 << names.indexOf('sheets')),
      0b11111,
      1 << names.indexOf('chartPpt'),
    ]) {
      const seen = new Map<number, number>([[of(mask), mask]]);
      for (let i = 0; i < names.length; i++)
        for (let j = i; j < names.length; j++) {
          const other = mask ^ (1 << i) ^ (i === j ? 0 : 1 << j);
          const v = of(other);
          expect(seen.get(v), `${other} and`).toBeUndefined();
          seen.set(v, other);
        }
    }
  });
});
