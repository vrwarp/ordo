/** The backgrounds of slides, and which shapes of the master they hide. */
import type JSZip from 'jszip';
import { type BackgroundFill, EMU_PER_PT, type HiddenMasterShapes } from './types.ts';
import { PART_RE, partHead, readBytes, relativePath, relById, relTarget } from './zip.ts';
import { child, num, parseXml, path, rootOf, type XNode } from '@ordo/pptx-scene/xml.ts';
import { insetsOf, PICTURE_HEAD_BYTES, pictureSize } from './pictures.ts';

const HIDES_MASTER_SHAPES = /^<p:(sld|sldLayout)\b[^>]*\sshowMasterSp="(0|false)"/;

/** The start tag of a part's root element (after the XML declaration and comments). */
function rootTag(xml: string): string {
  return /<p:[A-Za-z]+\b[^>]*>/.exec(xml)?.[0] ?? '';
}

/**
 * pptx-preview draws the shapes of a slide's master and layout under every slide, ignoring
 * `showMasterSp="0"` ("hide background graphics"): on a slide with its own full-slide picture, the
 * master's frame and ornaments are drawn over it. Lists the slides that hide them, for the page.
 */
export async function masterShapesHidden(
  zip: JSZip,
  order: string[],
  read: (name: string) => Promise<string | undefined>,
): Promise<HiddenMasterShapes[]> {
  const out: HiddenMasterShapes[] = [];
  const layouts = new Map<string, boolean>();
  for (let i = 0; i < order.length; i++) {
    const xml = await read(order[i]!);
    if (xml === undefined) continue;
    if (HIDES_MASTER_SHAPES.test(rootTag(xml))) {
      out.push({ slide: i, layout: true });
      continue;
    }
    const layout = await relTarget(zip, order[i]!, 'slideLayout');
    if (!layout) continue;
    let hides = layouts.get(layout);
    if (hides === undefined) {
      hides = HIDES_MASTER_SHAPES.test(rootTag((await read(layout)) ?? ''));
      layouts.set(layout, hides);
    }
    if (hides) out.push({ slide: i, layout: false });
  }
  return out;
}

/** The background a part names (`p:cSld/p:bg`): its blip fill, `null` for another fill, undefined for none. */
function backgroundOf(xml: string, name: string): XNode | null | undefined {
  const at = xml.indexOf('<p:bg>');
  if (at < 0) return undefined;
  // Past the part's start read: not known, so not corrected.
  const end = xml.indexOf('</p:bg>', at);
  if (end < 0) return null;
  const bg = rootOf(parseXml(xml.slice(at, end + 7), name));
  const bgPr = child(bg, 'p:bgPr');
  if (child(bg, 'p:bgRef') || child(bgPr, 'a:solidFill') || child(bgPr, 'a:gradFill')) return null;
  return child(bgPr, 'a:blipFill') ?? undefined;
}

/**
 * For each drawn slide whose background picture pptx-preview places wrongly (tiled, cropped, or in a fill
 * rectangle), where PowerPoint places it.
 */
export async function backgroundFills(
  zip: JSZip,
  order: string[],
  read: (name: string) => Promise<string | undefined>,
  notes: string[],
  slideW: number,
  slideH: number,
): Promise<BackgroundFill[]> {
  const out: BackgroundFill[] = [];
  /** A part's own background, with the part its relationships belong to. */
  const own = new Map<string, Promise<{ fill: XNode | null; part: string } | undefined>>();
  const ownOf = (part: string) => {
    let p = own.get(part);
    if (!p) {
      p = (async () => {
        const xml = await partHead(zip, part);
        if (!xml?.includes('<p:bg>')) return undefined;
        const fill = backgroundOf(xml, part);
        return fill === undefined ? undefined : { fill, part };
      })();
      own.set(part, p);
    }
    return p;
  };
  const up = new Map<string, Promise<string | undefined>>();
  const upOf = (part: string, type: string) => {
    let p = up.get(part);
    if (!p) {
      p = relTarget(zip, part, type);
      up.set(part, p);
    }
    return p;
  };
  const sizes = new Map<string, ReturnType<typeof pictureSize>>();
  for (let i = 0; i < order.length; i++) {
    try {
      let part: string | undefined = order[i]!;
      let found: { fill: XNode | null; part: string } | undefined;
      for (const type of ['slideLayout', 'slideMaster', '']) {
        found = await ownOf(part);
        if (found || !type) break;
        part = type === 'slideLayout' ? await relTarget(zip, part, type) : await upOf(part, type);
        if (!part) break;
      }
      const fill = found?.fill;
      if (!found || !fill) continue;
      const bg: BackgroundFill = { slide: i };
      const tile = child(fill, 'a:tile');
      if (tile) {
        const id = path(fill, 'a:blip')?.attrs['r:embed'];
        const media = id ? await relById(found.part, id, read) : undefined;
        if (!media) continue;
        if (!sizes.has(media)) {
          const head = await readBytes(zip, media, PICTURE_HEAD_BYTES, true);
          sizes.set(media, head && pictureSize(head));
        }
        const size = sizes.get(media);
        if (!size) continue;
        const a = tile.attrs;
        // The picture's size in points, scaled; then as fractions of the slide.
        const w = ((size.w / size.dpiX) * 72 * (num(a.sx) ?? 100_000)) / 100_000 / slideW;
        const h = ((size.h / size.dpiY) * 72 * (num(a.sy) ?? 100_000)) / 100_000 / slideH;
        if (!(w > 0 && h > 0)) continue;
        // The corner, edge middle or centre a tile is aligned to (tl, t, tr, l, ctr, r, bl, b, br).
        const algn = a.algn ?? 'tl';
        const ax = ['tr', 'r', 'br'].includes(algn)
          ? 1 - w
          : ['t', 'ctr', 'b'].includes(algn)
            ? (1 - w) / 2
            : 0;
        const ay = ['bl', 'b', 'br'].includes(algn)
          ? 1 - h
          : ['l', 'ctr', 'r'].includes(algn)
            ? (1 - h) / 2
            : 0;
        const flip = a.flip === 'x' || a.flip === 'y' || a.flip === 'xy' ? a.flip : 'none';
        bg.tile = {
          w,
          h,
          x: ax + (num(a.tx) ?? 0) / EMU_PER_PT / slideW,
          y: ay + (num(a.ty) ?? 0) / EMU_PER_PT / slideH,
          flip,
        };
      } else {
        const rect = insetsOf(path(fill, 'a:stretch', 'a:fillRect'));
        const crop = insetsOf(child(fill, 'a:srcRect'));
        if (!rect && !crop) continue;
        if (rect) bg.rect = rect;
        if (crop) bg.crop = crop;
      }
      out.push(bg);
    } catch (e) {
      notes.push(`${order[i]} background: ${(e as Error).message}`);
    }
  }
  return out;
}

/** The top-level fills of a theme's `a:bgFillStyleLst`, as XML. */
function backgroundStyles(theme: string): string[] {
  const at = theme.indexOf('<a:bgFillStyleLst>');
  const end = at < 0 ? -1 : theme.indexOf('</a:bgFillStyleLst>', at);
  if (end < 0) return [];
  const list = theme.slice(at + 18, end);
  const out: string[] = [];
  const re = /<a:(\w+)\b[^>]*?(\/)?>/g;
  for (let m = re.exec(list); m; m = re.exec(list)) {
    if (m[2]) {
      out.push(m[0]);
      continue;
    }
    // A fill does not hold a fill of its own kind.
    const close = list.indexOf(`</a:${m[1]}>`, re.lastIndex);
    if (close < 0) break;
    const stop = close + m[1]!.length + 5;
    out.push(list.slice(m.index, stop));
    re.lastIndex = stop;
  }
  return out;
}

/**
 * A theme fill with its placeholder colour (`phClr`) replaced by `color` (one colour element, as a
 * `p:bgRef` holds it): the placeholder's own changes (tint, shade, ...) follow the colour's. Undefined when
 * `color` is not one colour element.
 */
export function withPlaceholderColor(fill: string, color: string): string | undefined {
  const c =
    /^\s*<a:(scrgbClr|srgbClr|hslClr|sysClr|schemeClr|prstClr)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/a:\1>)\s*$/.exec(
      color,
    );
  if (!c) return undefined;
  const [, tag, attrs, inner = ''] = c;
  return fill.replace(
    /<a:schemeClr val="phClr"\s*(?:\/>|>([\s\S]*?)<\/a:schemeClr>)/g,
    (_m, own: string | undefined) => `<a:${tag}${attrs}>${inner}${own ?? ''}</a:${tag}>`,
  );
}

/**
 * A background that refers to a picture or gradient fill of its theme (`p:bgRef` idx 1001 and up: the
 * theme's background fill styles, as Office 2007 and 2010 themes use) is drawn by pptx-preview as a plain
 * colour. Writes the fill into the part (`p:bgPr`), a picture with a relationship to the theme's picture, a
 * gradient with the reference's colour in place of the placeholder colour, so pptx-preview draws it.
 */
export async function themeBackgrounds(
  zip: JSZip,
  notes: string[],
  read: (name: string) => Promise<string | undefined>,
): Promise<boolean> {
  let changed = false;
  // Most themes have no picture among their background styles: then nothing is read.
  let pictures = false;
  for (const t of Object.keys(zip.files).filter((n) => /^ppt\/theme\/[^/]+\.xml$/.test(n))) {
    const xml = await read(t);
    if (xml && backgroundStyles(xml).some((f) => /^<a:(blipFill|gradFill)\b/.test(f))) pictures = true;
  }
  if (!pictures) return false;
  const themes = new Map<string, Promise<string | undefined>>();
  const themeOf = (master: string) => {
    let t = themes.get(master);
    if (!t) {
      t = relTarget(zip, master, 'theme');
      themes.set(master, t);
    }
    return t;
  };
  for (const name of Object.keys(zip.files).filter((n) => PART_RE.test(n))) {
    try {
      if (!/<p:bgRef[^>]*\sidx="1\d\d\d"/.test((await partHead(zip, name)) ?? '')) continue;
      const xml = await read(name);
      const at = xml?.indexOf('<p:bgRef') ?? -1;
      if (!xml || at < 0) continue;
      const idx = num(/^<p:bgRef[^>]*\sidx="(\d+)"/.exec(xml.slice(at, at + 200))?.[1]);
      if (idx === undefined || idx < 1001) continue;
      let master: string | undefined = name;
      if (name.startsWith('ppt/slides/')) master = await relTarget(zip, name, 'slideLayout');
      if (master && !master.startsWith('ppt/slideMasters/'))
        master = await relTarget(zip, master, 'slideMaster');
      const themePart = master && (await themeOf(master));
      const theme = themePart && (await read(themePart));
      if (!themePart || !theme) continue;
      const fill = backgroundStyles(theme)[idx - 1001];
      const gt = xml.indexOf('>', at);
      const end = gt < 0 || xml[gt - 1] === '/' ? gt : xml.indexOf('</p:bgRef>', gt);
      if (end < 0) continue;
      const stop = end === gt ? gt + 1 : end + 10;
      if (fill?.startsWith('<a:gradFill')) {
        // The gradient's placeholder colour is the reference's colour; without one there is nothing to draw.
        const own = end > gt ? withPlaceholderColor(fill, xml.slice(gt + 1, end)) : undefined;
        if (!own) continue;
        zip.file(name, `${xml.slice(0, at)}<p:bgPr>${own}<a:effectLst/></p:bgPr>${xml.slice(stop)}`);
        changed = true;
        continue;
      }
      if (!fill?.startsWith('<a:blipFill')) continue;
      // A picture the theme recolours (a dither recoloured to near white, say) is worse drawn as it is
      // than the flat colour pptx-preview draws: pptx-preview ignores the recolouring.
      if (/<a:(duotone|clrChange|clrRepl|grayscl|biLevel)\b/.test(fill)) continue;
      const id = /\sr:embed="([^"]*)"/.exec(fill)?.[1];
      const media = id ? await relById(themePart, id, read) : undefined;
      if (!media || !zip.file(media)) continue;
      const slash = name.lastIndexOf('/');
      const relsPath = `${name.slice(0, slash)}/_rels/${name.slice(slash + 1)}.rels`;
      const rels =
        (await read(relsPath)) ??
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
      let rid = 'rIdOrdoBg';
      for (let i = 2; rels.includes(`Id="${rid}"`); i++) rid = `rIdOrdoBg${i}`;
      const close = rels.lastIndexOf('</Relationships>');
      if (close < 0) continue;
      const rel = `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${relativePath(name.slice(0, slash), media)}"/>`;
      zip.file(relsPath, rels.slice(0, close) + rel + rels.slice(close));
      const own = fill.replace(/\sr:embed="[^"]*"/, () => ` r:embed="${rid}"`);
      zip.file(name, `${xml.slice(0, at)}<p:bgPr>${own}<a:effectLst/></p:bgPr>${xml.slice(stop)}`);
      changed = true;
    } catch (e) {
      notes.push(`${name} theme background: ${(e as Error).message}`);
    }
  }
  return changed;
}
