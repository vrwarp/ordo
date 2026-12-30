/** The pictures and charts of a file: their size and crop, their names, and color profiles that a browser gets wrong. */
import type JSZip from 'jszip';
import { child, children, countUpTo, num, parseXml, path, rootOf, type XNode } from '@ordo/pptx-scene/xml.ts';
import { EMU_PER_PT, type Insets, type PictureClip } from './types.ts';
import { decodePart, readBytes, readText, resolvePath } from './zip.ts';

/** Most points of a custom outline a picture is clipped to. */
const MAX_PATH_POINTS = 4096;

/**
 * A custom geometry (`a:custGeom`) as SVG path data in points from the shape's corner, for a box of
 * `w` x `h` points; undefined when it uses what this does not draw (arcs, guide names) or is too long.
 */
export function custPath(geom: XNode | undefined, w: number, h: number): string | undefined {
  const paths = children(child(geom, 'a:pathLst'), 'a:path');
  if (!paths.length) return undefined;
  let d = '';
  let points = 0;
  for (const p of paths) {
    const pw = num(p.attrs.w);
    const ph = num(p.attrs.h);
    // A path without its own size is in the shape's EMU.
    const sx = pw ? w / pw : 1 / EMU_PER_PT;
    const sy = ph ? h / ph : 1 / EMU_PER_PT;
    for (const seg of p.children) {
      const cmd = { 'a:moveTo': 'M', 'a:lnTo': 'L', 'a:cubicBezTo': 'C', 'a:quadBezTo': 'Q', 'a:close': 'Z' }[
        seg.name
      ];
      if (!cmd) return undefined;
      d += cmd;
      for (const pt of children(seg, 'a:pt')) {
        const x = Number(pt.attrs.x);
        const y = Number(pt.attrs.y);
        if (!Number.isFinite(x) || !Number.isFinite(y) || ++points > MAX_PATH_POINTS) return undefined;
        d += `${+(x * sx).toFixed(2)} ${+(y * sy).toFixed(2)} `;
      }
    }
  }
  return d.trim() || undefined;
}
/** Largest picture read to remove its colour profile. */
const MAX_PICTURE_BYTES = 64 * 1024 * 1024;
/**
 * Most picture bytes inflated to remove colour profiles, over every picture. A stripped picture stays in
 * memory until the deck is written, and a few MB of deck can inflate to gigabytes of pictures.
 */
export const MAX_MEDIA_BYTES = 256 * 1024 * 1024;
/** The start of a picture searched for a colour profile. */
const PROFILE_HEAD_BYTES = 256 * 1024;

export async function pictureClips(
  order: string[],
  read: (name: string) => Promise<string | undefined>,
  notes: string[],
): Promise<PictureClip[]> {
  const out: PictureClip[] = [];
  for (let i = 0; i < order.length; i++) {
    const name = order[i]!;
    const xml = await read(name);
    if (!xml || !/prst="(ellipse|roundRect)"|<a:custGeom/.test(xml)) continue;
    let root: XNode | undefined;
    try {
      root = rootOf(parseXml(xml, name));
    } catch (e) {
      notes.push(`${name}: ${(e as Error).message}`);
      continue;
    }
    for (const pic of children(path(root, 'p:cSld', 'p:spTree'), 'p:pic')) {
      const spPr = child(pic, 'p:spPr');
      const cust = child(spPr, 'a:custGeom');
      const geom = child(spPr, 'a:prstGeom');
      const prst = cust ? 'path' : geom?.attrs.prst;
      if (prst !== 'ellipse' && prst !== 'roundRect' && prst !== 'path') continue;
      const xfrm = child(spPr, 'a:xfrm');
      if (!xfrm || num(xfrm.attrs.rot)) continue;
      // A flipped outline would need flipping too; pictures with one are rare.
      if (prst === 'path' && (xfrm.attrs.flipH === '1' || xfrm.attrs.flipV === '1')) continue;
      const off = child(xfrm, 'a:off');
      const ext = child(xfrm, 'a:ext');
      const pt = (v: string | undefined) => (num(v) ?? 0) / EMU_PER_PT;
      const clip: PictureClip = {
        slide: i,
        x: pt(off?.attrs.x),
        y: pt(off?.attrs.y),
        w: pt(ext?.attrs.cx),
        h: pt(ext?.attrs.cy),
        shape: prst,
      };
      if (prst === 'roundRect') {
        const gd = children(child(geom, 'a:avLst'), 'a:gd').find((g) => g.attrs.name === 'adj');
        const adj = num(/^val\s+(-?\d+)$/.exec(gd?.attrs.fmla ?? '')?.[1]) ?? 16_667;
        clip.radius = (Math.min(clip.w, clip.h) * Math.max(0, Math.min(50_000, adj))) / 100_000;
      }
      if (prst === 'path') {
        clip.d = custPath(cust, clip.w, clip.h);
        if (!clip.d) continue;
      }
      out.push(clip);
    }
  }
  return out;
}

/** Insets in thousandths of a percent as fractions; undefined when all are zero. */
export function insetsOf(n: XNode | undefined): Insets | undefined {
  if (!n) return undefined;
  const f = (k: string) => (num(n.attrs[k]) ?? 0) / 100_000;
  const v = { l: f('l'), t: f('t'), r: f('r'), b: f('b') };
  return v.l || v.t || v.r || v.b ? v : undefined;
}

/**
 * A picture's size in pixels and its resolution (pixels per inch; 96 when it states none), from the header
 * of a PNG, JPEG, GIF or BMP file.
 */
export function pictureSize(b: Uint8Array): { w: number; h: number; dpiX: number; dpiY: number } | undefined {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ok = (o: number, n: number) => o >= 0 && o + n <= b.length;
  let dpiX = 96;
  let dpiY = 96;
  if (ok(0, 24) && dv.getUint32(0) === 0x89504e47) {
    const w = dv.getUint32(16);
    const h = dv.getUint32(20);
    for (let o = 8, n = 0; ok(o, 8) && n < MAX_PICTURE_HEADERS; n++) {
      const len = dv.getUint32(o);
      const type = String.fromCharCode(b[o + 4]!, b[o + 5]!, b[o + 6]!, b[o + 7]!);
      if (type === 'pHYs' && ok(o + 8, 9) && b[o + 16] === 1) {
        dpiX = Math.round(dv.getUint32(o + 8) * 0.0254) || 96;
        dpiY = Math.round(dv.getUint32(o + 12) * 0.0254) || 96;
      }
      if (type === 'IDAT' || type === 'IEND') break;
      o += 12 + len;
    }
    return w && h ? { w, h, dpiX, dpiY } : undefined;
  }
  if (ok(0, 4) && dv.getUint16(0) === 0xffd8) {
    for (let o = 2, n = 0; ok(o, 4) && b[o] === 0xff && n < MAX_PICTURE_HEADERS; n++) {
      const m = b[o + 1]!;
      const len = dv.getUint16(o + 2);
      if (m === 0xe0 && ok(o + 4, 12) && dv.getUint32(o + 4) === 0x4a464946) {
        const unit = b[o + 11];
        const k = unit === 1 ? 1 : unit === 2 ? 2.54 : 0;
        if (k) {
          dpiX = dv.getUint16(o + 12) * k || 96;
          dpiY = dv.getUint16(o + 14) * k || 96;
        }
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc && ok(o + 5, 5)) {
        const h = dv.getUint16(o + 5);
        const w = dv.getUint16(o + 7);
        return w && h ? { w, h, dpiX, dpiY } : undefined;
      }
      o += 2 + len;
    }
    return undefined;
  }
  if (ok(0, 10) && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    const w = dv.getUint16(6, true);
    const h = dv.getUint16(8, true);
    return w && h ? { w, h, dpiX, dpiY } : undefined;
  }
  if (ok(0, 46) && b[0] === 0x42 && b[1] === 0x4d) {
    const w = Math.abs(dv.getInt32(18, true));
    const h = Math.abs(dv.getInt32(22, true));
    dpiX = Math.round(dv.getInt32(38, true) * 0.0254) || 96;
    dpiY = Math.round(dv.getInt32(42, true) * 0.0254) || 96;
    return w && h ? { w, h, dpiX, dpiY } : undefined;
  }
  return undefined;
}

/** Bytes of a picture's header read for its size (a JPEG's frame header follows its metadata). */
export const PICTURE_HEAD_BYTES = 256 * 1024;

/** Picture types pptx-preview loads (by extension), when their part name starts with `image`. */
const PICTURE_EXT = /\.(png|jpe?g|gif|emf|wmf|bmp|tiff?|svg)$/i;

/**
 * pptx-preview loads only media parts named `ppt/media/image*`; pictures named otherwise (pptxgenjs writes
 * `Slide-3-image-1.png`) are drawn as nothing, a slide background included. Rename them, and every
 * relationship that points to them.
 */
export async function renameMedia(
  zip: JSZip,
  notes: string[],
  read: (name: string) => Promise<string | undefined>,
): Promise<boolean> {
  const renames = new Map<string, string>();
  const taken = new Set<string>();
  for (const name of Object.keys(zip.files)) {
    const m = /^ppt\/media\/([^/]+)$/.exec(name);
    if (!m || m[1]!.startsWith('image') || !PICTURE_EXT.test(name)) continue;
    let to = `ppt/media/image-ordo-${m[1]}`;
    for (let i = 2; zip.file(to) || taken.has(to); i++) to = `ppt/media/image-ordo${i}-${m[1]}`;
    renames.set(name, to);
    taken.add(to);
  }
  // Only what was moved is pointed to.
  for (const [from, to] of renames) if (!(await moveFile(zip, from, to))) renames.delete(from);
  if (!renames.size) return false;
  for (const rels of Object.keys(zip.files).filter((n) => n.endsWith('.rels'))) {
    const xml = await read(rels);
    if (!xml) continue;
    const dir = rels.replace(/_rels\/[^/]+\.rels$/, '').replace(/\/$/, '');
    let hit = false;
    // Replacer functions here and below: a returned string is never read for `$` patterns.
    const next = xml.replace(/(\sTarget=")([^"]*)(")/g, (all, a: string, target: string, b: string) => {
      if (/^[a-z]+:/i.test(target)) return all; // external
      const to = renames.get(resolvePath(dir, decodePart(target)));
      if (!to) return all;
      hit = true;
      return `${a}${target.slice(0, target.lastIndexOf('/') + 1)}${to.slice(to.lastIndexOf('/') + 1)}${b}`;
    });
    if (hit) zip.file(rels, next);
  }
  const types = await readText(zip, '[Content_Types].xml');
  if (types) {
    // One pass over the entries, whatever the number of pictures.
    const next = types.replace(/PartName="\/([^"]*)"/g, (all, part: string) => {
      const to = renames.get(part);
      return to === undefined ? all : `PartName="/${to}"`;
    });
    if (next !== types) zip.file('[Content_Types].xml', next);
  }
  notes.push(`${renames.size} image(s) renamed for pptx-preview, which loads only media named image*`);
  return true;
}

/**
 * Give a part another name. A part read from the deck keeps its compressed bytes (JSZip's own `loadAsync`
 * adds every part from that same internal object), so a picture moves without being inflated, whatever its
 * size; anything else is read and written again.
 */
async function moveFile(zip: JSZip, from: string, to: string): Promise<boolean> {
  const f = zip.file(from);
  if (!f) return false;
  const internal = f as unknown as { _data?: unknown; _dataBinary?: boolean };
  if (internal._data != null && internal._dataBinary === true) {
    zip.file(to, internal._data as Uint8Array, { binary: true, date: f.date });
  } else {
    const b = await readBytes(zip, from, MAX_PICTURE_BYTES);
    if (!b) return false;
    zip.file(to, b);
  }
  zip.remove(from);
  return true;
}

/**
 * pptx-preview prints a placeholder title ("图表标题", "Chart Title") on every line, bar and area chart
 * without one. PowerPoint shows none when the title was deleted, and the series name when a chart with a
 * single series has an automatic title. Give such charts the title PowerPoint shows, or a blank one.
 *
 * Linear scans only: a lazy regular expression over a whole chart part (`<c:ser>[\s\S]*?<c:tx>...`)
 * backtracks for seconds on a few KB of unclosed series.
 */
export async function titleCharts(
  zip: JSZip,
  notes: string[],
  read: (name: string) => Promise<string | undefined>,
): Promise<boolean> {
  let titled = 0;
  for (const name of Object.keys(zip.files)) {
    if (!/^ppt\/charts\/chart[^/]*\.xml$/.test(name)) continue;
    const xml = await read(name);
    const at = xml?.indexOf(CHART_TAG) ?? -1;
    if (!xml || at < 0) continue;
    // Only the chart's own title counts (the first child of c:chart), not an axis title. A title with no
    // text of its own is automatic: PowerPoint shows the series name for one series, "Chart Title" else.
    const own = ownTitle(xml, at + CHART_TAG.length);
    if (own?.content.includes('<c:tx>')) continue;
    const deleted = /<c:autoTitleDeleted\s+val="(1|true)"/.test(xml);
    const seriesName = countUpTo(xml, '<c:ser>', 1) === 1 ? firstSeriesName(xml) : undefined;
    const text = own ? seriesName || 'Chart Title' : !deleted && seriesName ? seriesName : ' ';
    const tx = `<c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></c:rich></c:tx>`;
    // Spliced by position, never `String.replace` with a string: `$'` in a series name would expand.
    const title = own
      ? `<c:title>${tx}${own.content}</c:title>`
      : `<c:title>${tx}<c:overlay val="0"/></c:title>`;
    const rest = own ? own.end : at + CHART_TAG.length;
    zip.file(name, xml.slice(0, at) + CHART_TAG + title + xml.slice(rest));
    titled++;
  }
  if (titled)
    notes.push(`${titled} chart(s) given the title PowerPoint shows instead of pptx-preview's placeholder`);
  return titled > 0;
}

const CHART_TAG = '<c:chart>';

/**
 * The `c:title` that is the chart's first child (whitespace before it allowed), looked for at `from`, just
 * after `<c:chart>`: its content (empty for `<c:title/>`) and the offset just past it. Undefined when the
 * chart's first child is something else or the title is never closed.
 */
function ownTitle(xml: string, from: number): { content: string; end: number } | undefined {
  let i = from;
  while (i < xml.length && /\s/.test(xml[i]!)) i++;
  const next = xml[i + '<c:title'.length] ?? '';
  if (!xml.startsWith('<c:title', i) || !(next === '/' || next === '>' || /\s/.test(next))) return undefined;
  const gt = xml.indexOf('>', i);
  if (gt < 0) return undefined;
  if (xml[gt - 1] === '/') return { content: '', end: gt + 1 };
  const endTag = xml.indexOf('</c:title>', gt + 1);
  if (endTag < 0) return undefined;
  return { content: xml.slice(gt + 1, endTag), end: endTag + '</c:title>'.length };
}

/**
 * The name of the chart's first series (`c:ser`): the first `<c:v>text</c:v>` in its `c:tx`. The scans are
 * bounded to that series; a series that is never closed has no name.
 */
function firstSeriesName(xml: string): string | undefined {
  const ser = xml.indexOf('<c:ser>');
  if (ser < 0) return undefined;
  const serEnd = xml.indexOf('</c:ser>', ser);
  const tx = xml.indexOf('<c:tx>', ser);
  if (serEnd < 0 || tx < 0 || tx > serEnd) return undefined;
  const txEnd = xml.indexOf('</c:tx>', tx);
  const end = txEnd >= 0 && txEnd < serEnd ? txEnd : serEnd;
  for (let v = xml.indexOf('<c:v>', tx); v >= 0 && v < end; v = xml.indexOf('<c:v>', v + 1)) {
    // Text up to the next tag, which must close the value.
    const lt = xml.indexOf('<', v + 5);
    if (lt >= 0 && lt < end && xml.startsWith('</c:v>', lt)) return xml.slice(v + 5, lt);
  }
  return undefined;
}

/**
 * Drop embedded colour profiles from pictures (JPEG APP2 ICC_PROFILE segments, PNG iCCP chunks). Chromium
 * converts a picture from its profile; LibreOffice, the reference for now, uses the values as sRGB. At most
 * `budget` bytes of pictures are inflated in all (a stripped picture stays in memory until the deck is
 * written); the pictures after that keep their profiles.
 */
export async function stripColorProfiles(
  zip: JSZip,
  notes: string[],
  budget: number,
  signal?: AbortSignal,
): Promise<boolean> {
  let stripped = 0;
  let left = budget;
  let spent = false;
  for (const name of Object.keys(zip.files)) {
    if (!/^ppt\/media\/[^/]+\.(jpe?g|png)$/i.test(name)) continue;
    signal?.throwIfAborted();
    if (left <= 0) {
      spent = true;
      break;
    }
    // A profile sits before the image data: look for one in the first bytes before reading it all.
    const head = await readBytes(zip, name, Math.min(PROFILE_HEAD_BYTES, left), true);
    left -= head?.length ?? 0;
    const png = /\.png$/i.test(name);
    if (!head || !new TextDecoder('latin1').decode(head).includes(png ? 'iCCP' : 'ICC_PROFILE')) continue;
    const limit = Math.min(MAX_PICTURE_BYTES, left);
    const b = await readBytes(zip, name, limit);
    // A picture past the limit was inflated up to it.
    left -= b?.length ?? limit;
    if (!b) {
      if (limit < MAX_PICTURE_BYTES) spent = true;
      continue;
    }
    const out = png ? withoutIccp(b) : withoutJpegIcc(b);
    if (out) {
      zip.file(name, out);
      stripped++;
    }
  }
  if (stripped) notes.push(`${stripped} image color profile(s) removed`);
  if (spent)
    notes.push(
      `color profiles: images past ${Math.round(budget / 1024 / 1024)} MB in all are left as they are`,
    );
  return stripped > 0;
}

/** Segments or chunks read before a picture's image data (a real picture has a few dozen). */
const MAX_PICTURE_HEADERS = 4096;

/** A JPEG without its ICC_PROFILE segments, or undefined when it has none (or is not a JPEG). */
export function withoutJpegIcc(b: Uint8Array): Uint8Array | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  const keep: [number, number][] = [[0, 2]];
  let at = 2;
  let dropped = false;
  for (let n = 0; at + 4 <= b.length && b[at] === 0xff; n++) {
    if (n >= MAX_PICTURE_HEADERS) return undefined;
    const marker = b[at + 1]!;
    if (marker === 0xda || marker === 0xd9) break; // image data follows: everything from here is kept
    const len = (b[at + 2]! << 8) | b[at + 3]!;
    if (len < 2 || at + 2 + len > b.length) return undefined;
    const icc =
      marker === 0xe2 &&
      len >= 14 &&
      String.fromCharCode(...b.subarray(at + 4, at + 15)) === 'ICC_PROFILE' &&
      b[at + 15] === 0;
    if (icc) dropped = true;
    else keep.push([at, at + 2 + len]);
    at += 2 + len;
  }
  if (!dropped) return undefined;
  keep.push([at, b.length]);
  return concat(b, keep);
}

/**
 * A PNG without its iCCP chunk, or undefined when it has none (or is not a PNG). The chunk comes before the
 * image data (the PNG specification; decoders ignore one after it), so the walk stops at the first IDAT
 * and everything from there is kept as it is.
 */
export function withoutIccp(b: Uint8Array): Uint8Array | undefined {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 8 || sig.some((v, i) => b[i] !== v)) return undefined;
  const keep: [number, number][] = [[0, 8]];
  let at = 8;
  let dropped = false;
  for (let n = 0; at + 12 <= b.length; n++) {
    if (n >= MAX_PICTURE_HEADERS) return undefined;
    const len = ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    if (type === 'IDAT' || type === 'IEND') break;
    const end = at + 12 + len;
    if (end > b.length) return undefined;
    if (type === 'iCCP') dropped = true;
    else keep.push([at, end]);
    at = end;
  }
  if (!dropped) return undefined;
  keep.push([at, b.length]);
  return concat(b, keep);
}

/** The byte ranges `[start, end)` of `b`, joined. */
function concat(b: Uint8Array, ranges: [number, number][]): Uint8Array {
  const out = new Uint8Array(ranges.reduce((n, [s, e]) => n + e - s, 0));
  let o = 0;
  for (const [s, e] of ranges) {
    out.set(b.subarray(s, e), o);
    o += e - s;
  }
  return out;
}
