/**
 * The picture effects family (B5 Part B, plan §6 B5 deepen): a picture's reflection and inner shadow, read from its
 * own `p:pic/p:spPr/a:effectLst` (a picture takes no effect from a style reference). `pic:reflection` is the mirror
 * the converter writes and the renderer draws (`@ordo/pptx-scene` `isMirrorReflection`, the same rule, and on a turned
 * picture only one that turns with it); `pic:reflection:other` is any other (skewed, scaled, upward, sideways), still
 * rated approx and not drawn; `pic:innerShdw` the inner shadow. Under `--lo-compat` both are judged by the compat rule
 * `pictureFxLo` (owner OQ6 default): LibreOffice 24.2 draws neither.
 */
import { isMirrorReflection, reflectionTurns } from '@ordo/pptx-scene/walk.ts';
import { featureFamily } from './family.ts';
import { attributes, startTags } from './xml.ts';

export const PICTURE_FX_FEATURES = ['pic:reflection', 'pic:reflection:other', 'pic:innerShdw'] as const;
export type PictureFxFeature = (typeof PICTURE_FX_FEATURES)[number];

/** Pictures read in one part at most (a slide holds a few dozen). */
const MAX_PICTURES = 1_000;

/** The text of the first `<name ...>...</name>` (or `<name/>`) in `xml` from `from`, up to `to`; '' when none. */
function element(xml: string, name: string, from: number, to: number): string {
  const open = xml.indexOf(`<${name}`, from);
  if (open < 0 || open >= to) return '';
  for (const t of startTags(xml.slice(open, to), name)) {
    if (t.empty) return xml.slice(open, open + t.end);
    const close = xml.indexOf(`</${name}>`, open + t.end);
    return close < 0 || close >= to ? '' : xml.slice(open, close + name.length + 3);
  }
  return '';
}

/** The features of one part's pictures. Linear: each picture's own part of the XML is read once. */
export function pictureFxFeatures(xml: string): PictureFxFeature[] {
  const found = new Set<PictureFxFeature>();
  let n = 0;
  let after = 0;
  for (const t of startTags(xml, 'p:pic')) {
    if (++n > MAX_PICTURES) break;
    if (t.empty || t.at < after) continue;
    const close = xml.indexOf('</p:pic>', t.end);
    if (close < 0) break;
    after = close;
    const spPr = element(xml, 'p:spPr', t.end, close);
    if (!spPr) continue;
    const lst = element(spPr, 'a:effectLst', 0, spPr.length);
    if (!lst) continue;
    if (lst.includes('<a:innerShdw')) found.add('pic:innerShdw');
    for (const r of startTags(lst, 'a:reflection')) {
      const a = Object.fromEntries(attributes(r.attrs));
      const xf = [...startTags(spPr, 'a:xfrm')][0];
      const rot = xf ? Number(attributes(xf.attrs).get('rot') ?? 0) : 0;
      const turned = Number.isFinite(rot) && rot % 21_600_000 !== 0;
      found.add(
        isMirrorReflection(a) && (!turned || reflectionTurns(a)) ? 'pic:reflection' : 'pic:reflection:other',
      );
      break;
    }
  }
  return PICTURE_FX_FEATURES.filter((f) => found.has(f));
}

/** The picture effects family of the registry (`xmlFeatures` in `summary.json`). */
export const pictureFx = featureFamily({
  key: 'pictureFx',
  features: PICTURE_FX_FEATURES,
  detect: (src) => pictureFxFeatures(src.xml),
});
