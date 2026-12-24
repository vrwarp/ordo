import { DEFAULT_LYRIC_STYLE, type TextObject, type TextStyle } from '../../packages/domain/src/index.ts';
import { applyLook } from '../../apps/operator/src/views/editor/textLooks.ts';
import { allowedPair, FACTORS, type Levels } from './factors.ts';
import { allPairs } from './pairs.ts';

/**
 * The harness's cases (spec-fx H1): the pairwise set over `FACTORS` and the named regression cases of the BT items,
 * each as the stored text object a user's clicks produce (the look through the operator's own `applyLook`, then the
 * factor fields set over it) and the expectation text written from its factors by fixed rules (PowerPoint's documented
 * behaviour). The harness judges nothing: the expectations and flags are notes for the judges.
 */

export const HOSTS = ['output', 'editor', 'editor-2x', 'thumbnail', 'prepared'] as const;
export type Host = (typeof HOSTS)[number];

export type Case = { id: string; factors: Levels; object: TextObject; expectation: string[]; hosts: Host[] };

const BEND = {
  none: undefined,
  envelope: 'textInflate',
  wave: 'textWave1',
  path: 'textArchUp',
  circle: 'textCircle',
  affine: 'textSlantUp',
} as const;
const FONT: Record<'sans' | 'serif' | 'cjk', Partial<TextStyle>> = {
  sans: { fontFamily: 'Liberation Sans' },
  serif: { fontFamily: 'Liberation Serif' },
  cjk: { fontFamily: 'Liberation Sans', fallbackFonts: ['IPAGothic'] },
};
const TEXT = { sans: 'WordArt Ag', serif: 'WordArt Ag', cjk: '神の愛 Ag' } as const;
const MORE = ['Bent line two', 'Third'];
const rgba = (r: number, g: number, b: number, a = 1) => ({ r, g, b, a });

/** The stored text object of a case's factors. */
export function objectOf(f: Levels): TextObject {
  const size = Number(f.size);
  const lines = Number(f.lines);
  const first = TEXT[f.font];
  const text = [first, ...MORE.slice(0, lines - 1)].join('\n');
  const h = Math.min(1000, Math.round(size * 1.3 * lines + 60));
  let style: TextStyle = {
    ...DEFAULT_LYRIC_STYLE,
    ...FONT[f.font],
    fontWeight: 400,
    fontSizePx: size,
    color: rgba(250, 250, 250),
    align: 'center',
    valign: 'middle',
    lineHeight: 1.2,
    wrap: false,
    shadow: undefined,
    outline: undefined,
  };
  const lookId = { plain: 'clean', boxed: 'boxed', outlined: 'outline', glow: 'halo' }[f.look];
  style = applyLook(style, lookId);
  if (f.spacing === '+12') style = { ...style, letterSpacing: 12 };
  if (f.spacing === '-6') style = { ...style, letterSpacing: -6 };
  if (f.fill !== 'none')
    style = { ...style, fill: { color: rgba(30, 70, 170), radius: f.fill === 'rounded' ? 16 : 0 } };
  if (f.outline !== 'none')
    style = { ...style, outline: { width: Number(f.outline), color: rgba(200, 30, 30) } };
  if (f.glow !== 'none') style = { ...style, glow: { radius: 10, color: rgba(255, 210, 0, 0.8) } };
  if (f.shadow === 'hard') style = { ...style, shadow: { dx: 8, dy: 8, blur: 0, color: rgba(0, 0, 0, 0.8) } };
  if (f.shadow === 'soft')
    style = { ...style, shadow: { dx: 0, dy: 6, blur: 20, color: rgba(0, 0, 0, 0.8) } };
  const preset = BEND[f.bend];
  return {
    id: 'combo',
    type: 'text',
    box: { x: 160, y: Math.round((1080 - h) / 2), w: 1600, h, rotation: 0 },
    text,
    style,
    opacity: 1,
    // Mixed: the first word spaced +12, the rest at 0.
    ...(f.spacing === 'mixed' ? { runs: [{ start: 0, end: first.indexOf(' '), letterSpacing: 12 }] } : {}),
    ...(preset ? { warp: { preset } } : {}),
    ...(f.vertical === 'vertical' ? { writing: { upright: 'cjk' as const } } : {}),
  } as TextObject;
}

/** What a host's picture is, in words (README.md and each case's expectation.md). */
export const HOST_WORDS: Record<Host, string> = {
  output: 'the live output screen (1920x1080, scale 1)',
  editor: "the editor's canvas on a standard screen (density 1, 1920x1080)",
  'editor-2x': "the editor's canvas on a HiDPI screen (density 2, 3840x2160)",
  thumbnail: 'the slide thumbnail (320x180)',
  prepared:
    'the prepared (baked) picture a 1080p screen shows: drawn at 3840x2160, encoded to PNG, decoded at 1920x1080',
};

/** A case's settings in words, one line per factor that is set (expectation.md). */
export function settingsOf(f: Levels, o: TextObject): string[] {
  const preset = BEND[f.bend];
  const out = [
    `text: ${JSON.stringify(o.text)} (${f.lines} line${f.lines === '1' ? '' : 's'}), ${f.font === 'cjk' ? 'Liberation Sans with IPAGothic for CJK' : `Liberation ${f.font === 'serif' ? 'Serif' : 'Sans'}`}, ${f.size} px, near-white, centred`,
    `box: ${o.box.w} x ${o.box.h} px at (${o.box.x}, ${o.box.y}) on a 1920 x 1080 slide (the slide itself is transparent, shown over dark grey)`,
    `bend: ${f.bend}${preset ? ` (preset ${preset})` : ''}`,
    `letter spacing: ${f.spacing === 'mixed' ? '+12 px on the first word only' : `${f.spacing} px`}`,
    `look button: ${f.look}`,
  ];
  if (f.fill !== 'none') out.push(`box fill: blue${f.fill === 'rounded' ? ', rounded corners (16 px)' : ''}`);
  if (f.outline !== 'none') out.push(`outline: red, ${f.outline} px`);
  if (f.glow !== 'none') out.push('glow: yellow, 10 px');
  if (f.shadow !== 'none')
    out.push(
      `shadow: ${f.shadow === 'hard' ? 'hard, 8 px down and right' : 'soft, blurred 20 px, 6 px down'}`,
    );
  if (f.vertical === 'vertical')
    out.push('writing: vertical (CJK upright), stored but not drawable in this build');
  return out;
}

/** The expectation lines of a case, from its factors by fixed rules. */
export function expectationOf(f: Levels): string[] {
  const out: string[] = [];
  const bent = f.bend !== 'none';
  if (f.bend === 'envelope' || f.bend === 'wave')
    out.push("each line is stretched between the warp's top and bottom curves and spans the box's width");
  if (f.bend === 'path' || f.bend === 'circle')
    out.push('each letter stands on the arc, turned with it; the font size is kept');
  if (f.bend === 'affine') out.push('the text is slanted as one piece (a parallelogram), not curved');
  if (f.spacing !== '0') {
    const how =
      f.spacing === '+12'
        ? 'wider'
        : f.spacing === '-6'
          ? 'narrower (letters may touch)'
          : 'wider in the first word only';
    out.push(
      bent
        ? `letter spacing makes the gaps between letters ${how} along the bend; the line still spans the bend's width; spacing after the last letter does not move or shrink the line`
        : `letter spacing makes the gaps between letters ${how}`,
    );
  }
  if (f.fill !== 'none' || f.look === 'boxed')
    out.push(
      bent
        ? 'the box lies behind the bent text and covers its whole extent; the box itself is not bent'
        : 'the box lies behind the text and covers its lines plus the insets',
    );
  if (f.fill === 'rounded') out.push('the box has rounded corners');
  if (f.outline !== 'none' || f.look === 'outlined')
    out.push('every letter has an outline of even width that follows its shape');
  if (f.glow !== 'none' || f.look === 'glow')
    out.push(
      `glow surrounds the letters (and their outline)${f.shadow !== 'none' ? '; the shadow lies under the glow' : ''}`,
    );
  if (f.shadow === 'hard') out.push('a sharp shadow offset down and right by 8 px');
  if (f.shadow === 'soft') out.push('a soft blurred shadow below the text');
  if (f.vertical === 'vertical')
    out.push(
      'vertical writing is not drawable in this build (no upright painter; run.json notDrawable): the text is drawn horizontally, judge it as horizontal text',
    );
  if (f.font === 'cjk') out.push('CJK characters are drawn in a CJK face (no boxes or blanks)');
  if (f.lines === '3')
    out.push(
      bent ? "three lines, dealt to the warp's text areas, each filling its area" : 'three lines, centred',
    );
  out.push('same picture in every host up to scale');
  return out;
}

const NAMED: { id: string; f: Partial<Levels> }[] = [
  { id: 'bt1-inflate-spaced', f: { bend: 'envelope', spacing: '+12', size: '96' } },
  { id: 'bt1-inflate-tight', f: { bend: 'envelope', spacing: '-6', size: '96' } },
  { id: 'bt1-arch-mixed', f: { bend: 'path', spacing: 'mixed', size: '96' } },
  { id: 'bt2-inflate-boxed', f: { bend: 'envelope', fill: 'boxed', look: 'boxed', size: '96' } },
  { id: 'bt2-arch-rounded', f: { bend: 'path', fill: 'rounded', size: '96' } },
  { id: 'bt3-inflate-outline', f: { bend: 'envelope', outline: '8', size: '96' } },
];
const BASE: Levels = Object.fromEntries(Object.entries(FACTORS).map(([k, v]) => [k, v[0]])) as Levels;

/** Every case: the pairwise set (`p01`...), then the named regression cases. */
export function allCases(): Case[] {
  const pairs = allPairs(FACTORS, allowedPair as never) as Levels[];
  const list = [
    ...pairs.map((f, i) => ({ id: `p${String(i + 1).padStart(2, '0')}`, f })),
    ...NAMED.map((n) => ({ id: n.id, f: { ...BASE, ...n.f } })),
  ];
  return list.map(({ id, f }) => ({
    id,
    factors: f,
    object: objectOf(f),
    expectation: expectationOf(f),
    hosts: [...HOSTS],
  }));
}
