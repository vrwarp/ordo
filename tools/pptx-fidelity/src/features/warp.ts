import { TEXT_WARPS } from '@ordo/domain';
import { textWarpGeometry, warpMode } from '@ordo/renderer/geom/textwarp.ts';
import { featureFamily } from './family.ts';
import { attributes, startTags } from './xml.ts';

/**
 * The WordArt family (`index.ts`; B3, spec-b3-wordart §11): the warps (`<a:prstTxWarp prst>`) of a slide's own XML,
 * by how the warp painter maps them (`text/warp.ts`): `textWarp:affine` (Plain Text, the slants: one matrix),
 * `textWarp:envelope` (between two paths) or `textWarp:path` (along one: Arch Up, Arch Down, Circle, Button), each at
 * its default adjust values; `textWarp:loDiffers` when one is a warp LibreOffice draws with its own geometry (the
 * reference the harness scores against is then not ECMA-376's: geom-gen's warp-exceptions.ts names the five, and
 * `exceptions.ts` excepts a slide whose only warps are those), `textWarp:loMatches` when one is a warp LibreOffice
 * draws as ECMA-376 does; `textWarp:unknown` for a name not among the 40 (the
 * converter keeps it residual). `textNoShape` is no warp. With WordArt drawn natively these slides are no longer in F,
 * so this family keeps them a group of the report (per feature, as the text features are), beside the `art:warp`
 * cause group of the slides still residual.
 */

/** The family's features, in report order. */
export const WARP_FEATURES = [
  'textWarp:affine',
  'textWarp:envelope',
  'textWarp:path',
  'textWarp:loDiffers',
  'textWarp:loMatches',
  'textWarp:unknown',
] as const;
export type WarpFeature = (typeof WARP_FEATURES)[number];

/**
 * The warps LibreOffice draws with its own geometry, not ECMA-376's (geom-gen `WARP_EXCEPTIONS`; pinned equal by
 * warp.test.ts). Kept here so the harness does not load the probe's tool.
 */
export const WARP_LO_DIFFERS: ReadonlySet<string> = new Set([
  'textArchDown',
  'textArchUp',
  'textButton',
  'textCircle',
  'textInflateTop',
]);

const KNOWN: ReadonlySet<string> = new Set(TEXT_WARPS);
const modes = new Map<string, WarpFeature>();

/** The painter's mode of a preset at its default adjust values (a 1000 px square box), memoised. */
function modeOf(preset: string): WarpFeature {
  let m = modes.get(preset);
  if (!m) {
    const g = textWarpGeometry(preset, 1000, 1000);
    m = g ? (`textWarp:${warpMode(g)}` as WarpFeature) : 'textWarp:unknown';
    modes.set(preset, m);
  }
  return m;
}

/** The warp features of one part's XML (in any order). Linear: each tag is read once. */
export function warpFeatures(xml: string): string[] {
  const out = new Set<string>();
  for (const t of startTags(xml, 'a:prstTxWarp')) {
    const prst = attributes(t.attrs).get('prst') ?? '';
    if (prst === 'textNoShape') continue;
    if (!KNOWN.has(prst)) {
      out.add('textWarp:unknown');
      continue;
    }
    out.add(modeOf(prst));
    out.add(WARP_LO_DIFFERS.has(prst) ? 'textWarp:loDiffers' : 'textWarp:loMatches');
    if (out.size === WARP_FEATURES.length) break;
  }
  return [...out];
}

export const warp = featureFamily({
  key: 'warp',
  features: WARP_FEATURES,
  detect: (src) => warpFeatures(src.xml),
});
