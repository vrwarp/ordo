/** What is written differently in a file before pptx-preview reads it, because it reads only the usual form. */
import type JSZip from 'jszip';
import { decodePart, readText, relsOf, relTarget, tagAttrs } from './zip.ts';
import { child, children, num, parseXml, path, rootOf, startTags, type XNode } from '@ordo/pptx-scene/xml.ts';

/** The namespace and relationship-type root of Strict OOXML (ISO/IEC 29500 Strict). */
const STRICT = 'http://purl.oclc.org/ooxml/';
const STRICT_URI =
  /http:\/\/purl\.oclc\.org\/ooxml\/(drawingml|presentationml|spreadsheetml|wordprocessingml|officeDocument)\/([A-Za-z0-9/-]+)/g;
/** Strict names that differ in Transitional (the rest only move under `.../2006/`). */
const STRICT_RENAMED: Record<string, string> = {
  'officeDocument/relationships/metadata/thumbnail':
    'http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail',
  'officeDocument/relationships/metadata/core-properties':
    'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  'officeDocument/relationships/extendedProperties':
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties',
  'officeDocument/relationships/customProperties':
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties',
  'officeDocument/extendedProperties':
    'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties',
  'officeDocument/customProperties':
    'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties',
};
/** DrawingML and PresentationML parts, whose Strict percentages (`"90%"`) are thousandths in Transitional. */
const PERCENT_PART_RE =
  /^ppt\/(slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters|theme)\/[^/]+\.xml$/;

/**
 * A part of a Strict OOXML deck in its Transitional form: namespace and relationship-type URIs, and, with
 * `percents`, percentage attributes (`val="90%"` is `val="90000"`). pptx-preview knows only Transitional
 * URIs: in a Strict deck it finds no theme, layout or master and draws no slide at all.
 */
export function strictToTransitional(xml: string, percents: boolean): string {
  let out = xml.replace(STRICT_URI, (_m, area: string, rest: string) => {
    const key = `${area}/${rest}`;
    return STRICT_RENAMED[key] ?? `http://schemas.openxmlformats.org/${area}/2006/${rest}`;
  });
  if (percents)
    out = out.replace(/<[^<>!?]*>/g, (tag) =>
      tag.replace(
        /(\s[\w:.-]+=")(-?\d+(?:\.\d+)?)%"/g,
        (_m, pre: string, n: string) => `${pre}${Math.round(Number(n) * 1000)}"`,
      ),
    );
  return out;
}

/** Rewrite a Strict deck's XML parts, relationships and content types to Transitional (see above). */
export async function repairStrict(
  zip: JSZip,
  notes: string[],
  read: (name: string) => Promise<string | undefined>,
): Promise<boolean> {
  const root = (await readText(zip, '_rels/.rels')) ?? '';
  const presRels = (await readText(zip, 'ppt/_rels/presentation.xml.rels')) ?? '';
  if (!root.includes(STRICT) && !presRels.includes(STRICT)) return false;
  let n = 0;
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name]?.dir || !/\.(xml|rels)$/i.test(name)) continue;
    const xml = await read(name);
    if (xml === undefined || !xml.includes(STRICT)) continue;
    zip.file(name, strictToTransitional(xml, PERCENT_PART_RE.test(name)));
    n++;
  }
  notes.push(`Strict OOXML: ${n} part${n === 1 ? '' : 's'} rewritten to Transitional`);
  return n > 0;
}

/**
 * Give every group transform (`p:grpSpPr/a:xfrm`) all four of `a:off`, `a:ext`, `a:chOff` and `a:chExt`.
 * Each is optional; pptx-preview reads all four and stops drawing the deck (no slide at all) on a group
 * without one. A missing offset is the origin (as LibreOffice reads it) and a missing size is the other
 * one, so a group without child extents does not scale its shapes.
 */
export function completeGroupTransforms(xml: string): string {
  let out = '';
  let last = 0;
  /** Where the last group's properties close: a tag before it is inside them (one scan, not one each). */
  let after = 0;
  for (const [start, end] of startTags(xml, 'p:grpSpPr')) {
    if (xml[end - 2] === '/' || start < after) continue;
    const close = xml.indexOf('</p:grpSpPr>', end);
    if (close < 0) break;
    after = close;
    const inner = xml.slice(end, close);
    const tag = startTags(inner, 'a:xfrm')[0];
    if (!tag) continue;
    const xs = end + tag[0];
    const selfClosing = inner[tag[1] - 2] === '/';
    const xclose = selfClosing ? tag[1] : inner.indexOf('</a:xfrm>', tag[1]);
    if (xclose < 0) continue;
    const xe = end + xclose + (selfClosing ? 0 : '</a:xfrm>'.length);
    const span = xml.slice(xs, xe);
    let x: XNode | undefined;
    try {
      x = rootOf(parseXml(span, 'a:xfrm'));
    } catch {
      continue;
    }
    const got = (name: string) => {
      const a = child(x, name)?.attrs;
      return a && Object.keys(a).length ? a : undefined;
    };
    const off = got('a:off');
    const ext = got('a:ext');
    const chOff = got('a:chOff');
    const chExt = got('a:chExt');
    if (off && ext && chOff && chExt) continue;
    const pt = (a: Record<string, string> | undefined, k1: string, k2: string) =>
      `${k1}="${num(a?.[k1]) ?? 0}" ${k2}="${num(a?.[k2]) ?? 0}"`;
    const head = xml.slice(xs, end + tag[1] - (selfClosing ? 2 : 1));
    out +=
      xml.slice(last, xs) +
      `${head}><a:off ${pt(off, 'x', 'y')}/><a:ext ${pt(ext ?? chExt, 'cx', 'cy')}/>` +
      `<a:chOff ${pt(chOff, 'x', 'y')}/><a:chExt ${pt(chExt ?? ext, 'cx', 'cy')}/></a:xfrm>`;
    last = xe;
  }
  return last ? out + xml.slice(last) : xml;
}

/** The placeholders pptx-preview can find on a layout: those directly in its shape tree, by idx and type. */
export function topPlaceholders(root: XNode | undefined): { idx: Set<string>; type: Set<string> } {
  const out = { idx: new Set<string>(), type: new Set<string>() };
  for (const sp of children(path(root, 'p:cSld', 'p:spTree'), 'p:sp')) {
    const ph = path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph');
    if (ph?.attrs.idx) out.idx.add(ph.attrs.idx);
    if (ph?.attrs.type) out.type.add(ph.attrs.type);
  }
  return out;
}

/** Placeholders for the date, footer, slide number and header: LibreOffice draws none without a place. */
const FOOTER_TYPES = new Set(['dt', 'ftr', 'sldNum', 'hdr']);

/**
 * A slide placeholder without a position of its own whose layout has no placeholder pptx-preview matches
 * it to (by idx, or by type when it has no idx): pptx-preview stops drawing the deck on it. Give it the
 * position it inherits (the layout's placeholder of its type, else the master's). When nothing places it,
 * drop a date, footer, slide number or header (LibreOffice draws none) and give anything else the whole
 * slide (`slide`, in EMU), so its text is still drawn.
 */
export function placeOrphanPlaceholders(
  xml: string,
  layout: { idx: Set<string>; type: Set<string> },
  inherited: (ph: { type: string; idx?: string }) => XNode | undefined,
  slide: { cx: number; cy: number },
): { xml: string; placed: number; dropped: number } {
  let out = '';
  let last = 0;
  let placed = 0;
  let dropped = 0;
  /** Where the last shape ends: shapes do not nest, so each is scanned once. */
  let after = 0;
  for (const [start, tagEnd] of startTags(xml, 'p:sp')) {
    if (start < after || xml[tagEnd - 2] === '/') continue;
    const close = xml.indexOf('</p:sp>', tagEnd);
    if (close < 0) break;
    const end = close + '</p:sp>'.length;
    after = end;
    const span = xml.slice(start, end);
    if (!span.includes('<p:ph')) continue;
    let sp: XNode | undefined;
    try {
      sp = rootOf(parseXml(span, 'p:sp'));
    } catch {
      continue;
    }
    const ph = path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph');
    const spPr = child(sp, 'p:spPr');
    if (!ph || !spPr || child(spPr, 'a:xfrm')) continue;
    const { idx, type } = ph.attrs;
    if (idx ? layout.idx.has(idx) : !type || layout.type.has(type)) continue;
    let xfrm = inherited({ type: type ?? 'obj', idx });
    let off = child(xfrm, 'a:off')?.attrs;
    let ext = child(xfrm, 'a:ext')?.attrs;
    if (!off || !ext) {
      if (FOOTER_TYPES.has(type ?? '')) {
        out += xml.slice(last, start);
        last = end;
        dropped++;
        continue;
      }
      xfrm = undefined;
      off = { x: '0', y: '0' };
      ext = { cx: String(slide.cx), cy: String(slide.cy) };
    }
    const attrs = Object.entries(xfrm?.attrs ?? {})
      .filter(([k]) => k === 'rot' || k === 'flipH' || k === 'flipV')
      .map(([k, v]) => ` ${k}="${num(v) ?? (v === 'true' ? 1 : 0)}"`)
      .join('');
    const own =
      `<a:xfrm${attrs}><a:off x="${num(off.x) ?? 0}" y="${num(off.y) ?? 0}"/>` +
      `<a:ext cx="${num(ext.cx) ?? 0}" cy="${num(ext.cy) ?? 0}"/></a:xfrm>`;
    const pe = startTags(span, 'p:spPr')[0]![1];
    const fixed =
      span[pe - 2] === '/'
        ? `${span.slice(0, pe - 2).trimEnd()}>${own}</p:spPr>${span.slice(pe)}`
        : span.slice(0, pe) + own + span.slice(pe);
    out += xml.slice(last, start) + fixed;
    last = end;
    placed++;
  }
  return { xml: last ? out + xml.slice(last) : xml, placed, dropped };
}

/**
 * Drop `[Content_Types].xml` overrides that name a part the package does not have. pptxgenjs writes one
 * slide-master override per slide but only one master; PowerPoint and LibreOffice ignore the extra
 * entries, pptx-preview opens every listed master and stops drawing (nothing at all) on the first missing
 * one.
 */
export async function repairContentTypes(zip: JSZip, notes: string[]): Promise<boolean> {
  const xml = await readText(zip, '[Content_Types].xml');
  if (xml === undefined) return false;
  let dropped = 0;
  let out = '';
  let last = 0;
  for (const [start, end] of startTags(xml, 'Override')) {
    if (xml[end - 2] !== '/') continue; // only empty elements, `<Override .../>`, are dropped
    const part = /PartName="([^"]*)"/.exec(xml.slice(start, end))?.[1];
    if (part === undefined || zip.file(decodePart(part).replace(/^\/+/, ''))) continue;
    out += xml.slice(last, start);
    last = end;
    dropped++;
  }
  if (!dropped) return false;
  zip.file('[Content_Types].xml', out + xml.slice(last));
  notes.push(`[Content_Types].xml: ${dropped} entr${dropped === 1 ? 'y' : 'ies'} for missing parts removed`);
  return true;
}

/** Most layout and master copies made for slides with their own colour mapping. */
const MAX_OVERRIDE_COPIES = 64;
const CT_LAYOUT = 'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml';
const CT_MASTER = 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml';

/** A relationships part with the target of its first relationship of `type` replaced. */
export function retarget(rels: string, type: string, target: string): string {
  for (const [start, end] of startTags(rels, 'Relationship')) {
    const tag = rels.slice(start, end);
    if (!new RegExp(`Type="[^"]*/${type}"`).test(tag)) continue;
    return rels.slice(0, start) + tag.replace(/Target="[^"]*"/, `Target="${target}"`) + rels.slice(end);
  }
  return rels;
}

/** The first free `<dir>/<stem><n>.xml` part name. */
function freePart(zip: JSZip, dir: string, stem: string): string {
  for (let n = 1; ; n++) {
    const p = `${dir}/${stem}${n}.xml`;
    if (!zip.file(p)) return p;
  }
}

/**
 * pptx-preview ignores a slide's own colour mapping (`p:clrMapOvr/a:overrideClrMapping`, typically a dark
 * slide in a light deck: bg1 → dk1, tx1 → lt1) and maps every scheme colour through its master's
 * `p:clrMap`: the slide's dark background and light text come out white and black. Each such slide is
 * pointed to a copy of its layout, and of that layout's master with the slide's mapping as its `p:clrMap`,
 * so the slide's own colours, its background and what it inherits resolve as in PowerPoint and LibreOffice.
 */
export async function applyColorOverrides(zip: JSZip, notes: string[]): Promise<boolean> {
  let types = await readText(zip, '[Content_Types].xml');
  if (types === undefined || !types.includes('</Types>')) return false;
  const slides = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/[^/]+\.xml$/.test(n))
    .sort();
  /** Copies by original part and mapping. */
  const copies = new Map<string, string>();
  let made = 0;
  let changed = false;
  for (const slide of slides) {
    const xml = await readText(zip, slide);
    if (xml === undefined) continue;
    const ovr = /<p:clrMapOvr>\s*(<a:overrideClrMapping\b[^>]*>)/.exec(xml)?.[1];
    if (!ovr) continue;
    const mapping = [...tagAttrs(ovr)].filter(([k]) => !k.includes(':'));
    const layout = await relTarget(zip, slide, 'slideLayout');
    const master = layout && (await relTarget(zip, layout, 'slideMaster'));
    const layoutXml = layout && (await readText(zip, layout));
    const masterXml = master && (await readText(zip, master));
    if (!layout || !master || layoutXml === undefined || masterXml === undefined) continue;
    const clrMap = /<p:clrMap\b[^>]*>/.exec(masterXml);
    if (!clrMap) continue;
    const merged = tagAttrs(clrMap[0]);
    // The master's own mapping (written again, as PowerPoint often does) changes nothing.
    if (mapping.every(([k, v]) => (merged.get(k) ?? k) === v)) continue;
    for (const [k, v] of mapping) merged.set(k, v);
    const key = [...merged].map(([k, v]) => `${k}=${v}`).join(' ');
    let newLayout = copies.get(`${layout}|${key}`);
    if (!newLayout) {
      if (made >= MAX_OVERRIDE_COPIES) {
        notes.push(`${slide}: color mapping left to its master (more than ${MAX_OVERRIDE_COPIES} copies)`);
        continue;
      }
      let newMaster = copies.get(`${master}|${key}`);
      if (!newMaster) {
        newMaster = freePart(zip, 'ppt/slideMasters', 'slideMaster');
        const attrs = [...merged].map(([k, v]) => ` ${k}="${v}"`).join('');
        let rest = masterXml.slice(clrMap.index + clrMap[0].length);
        const close = rest.indexOf('</p:clrMap>');
        if (!clrMap[0].endsWith('/>') && close >= 0) rest = rest.slice(close + '</p:clrMap>'.length);
        zip.file(newMaster, `${masterXml.slice(0, clrMap.index)}<p:clrMap${attrs}/>${rest}`);
        const mrels = await readText(zip, relsOf(master));
        if (mrels !== undefined) zip.file(relsOf(newMaster), mrels);
        types = types.replace(
          '</Types>',
          `<Override PartName="/${newMaster}" ContentType="${CT_MASTER}"/></Types>`,
        );
        copies.set(`${master}|${key}`, newMaster);
        made++;
      }
      newLayout = freePart(zip, 'ppt/slideLayouts', 'slideLayout');
      zip.file(newLayout, layoutXml);
      const lrels = (await readText(zip, relsOf(layout))) ?? '';
      const masterName = newMaster.slice(newMaster.lastIndexOf('/') + 1);
      zip.file(relsOf(newLayout), retarget(lrels, 'slideMaster', `../slideMasters/${masterName}`));
      types = types.replace(
        '</Types>',
        `<Override PartName="/${newLayout}" ContentType="${CT_LAYOUT}"/></Types>`,
      );
      copies.set(`${layout}|${key}`, newLayout);
      made++;
    }
    const srels = await readText(zip, relsOf(slide));
    if (srels === undefined) continue;
    const layoutName = newLayout.slice(newLayout.lastIndexOf('/') + 1);
    zip.file(relsOf(slide), retarget(srels, 'slideLayout', `../slideLayouts/${layoutName}`));
    changed = true;
  }
  if (changed) zip.file('[Content_Types].xml', types);
  return changed;
}

/**
 * pptx-preview guesses the unit of a grouped shape's offset: an x of at most 20000 in magnitude is taken
 * for twentieths of a point, and the shape's offset and size are read in that unit (`$n`/`Jn` in its
 * source): a text box at the group's origin, common in Google Slides decks, is drawn hundreds of times too
 * large and its text lands off the slide. The group's own child origin (`a:chOff`) is guessed the same way
 * for x and y. Moving a group's child coordinates (its `a:chOff` and its children's `a:off` by the same
 * amount) changes nothing in the picture and takes every value out of the misread range. Returns the part
 * rewritten, or the same string when no group needs it (or the tags cannot be matched to the tree).
 */
export function moveGroupOrigins(xml: string, root: XNode | undefined): string {
  if (!root || !xml.includes('<p:grpSp')) return xml;
  const LIMIT = 20_000;
  const shifts = new Map<XNode, { dx: number; dy: number }>();
  const offOf = (c: XNode): XNode | undefined =>
    c.name === 'p:grpSp'
      ? path(c, 'p:grpSpPr', 'a:xfrm', 'a:off')
      : c.name === 'p:graphicFrame'
        ? path(c, 'p:xfrm', 'a:off')
        : path(c, 'p:spPr', 'a:xfrm', 'a:off');
  const offs: XNode[] = [];
  const visit = (n: XNode) => {
    if (n.name === 'a:off' || n.name === 'a:chOff') offs.push(n);
    if (n.name === 'p:grpSp') {
      const chOff = path(n, 'p:grpSpPr', 'a:xfrm', 'a:chOff');
      const cx = num(chOff?.attrs.x);
      const cy = num(chOff?.attrs.y);
      if (chOff && cx !== undefined && cy !== undefined) {
        const kids = n.children
          .filter((c) => /^p:(sp|pic|cxnSp|grpSp|graphicFrame)$/.test(c.name))
          .map(offOf)
          .filter((o): o is XNode => o !== undefined && num(o.attrs.x) !== undefined);
        const xs = [cx, ...kids.map((o) => num(o.attrs.x)!)];
        const dx = xs.some((x) => Math.abs(x) <= LIMIT) ? LIMIT + 1 - xs.reduce((a, b) => Math.min(a, b)) : 0;
        const dy = Math.abs(cy) <= LIMIT ? LIMIT + 1 - cy : 0;
        if (dx || dy) {
          shifts.set(chOff, { dx, dy });
          for (const o of kids) shifts.set(o, { dx, dy });
        }
      }
    }
    for (const c of n.children) visit(c);
  };
  visit(root);
  if (!shifts.size) return xml;
  // The tree's `a:off` and `a:chOff` elements in document order are the part's tags in document order.
  const tags = [...startTags(xml, 'a:off'), ...startTags(xml, 'a:chOff')].sort((a, b) => a[0] - b[0]);
  if (tags.length !== offs.length) return xml;
  let out = '';
  let last = 0;
  tags.forEach(([start, end], i) => {
    const n = offs[i]!;
    const sh = shifts.get(n);
    if (!sh) return;
    const x = num(n.attrs.x);
    const y = num(n.attrs.y);
    let tag = xml.slice(start, end);
    if (x !== undefined && sh.dx) tag = tag.replace(/(\sx=)("|')[^"']*\2/, `$1"${x + sh.dx}"`);
    if (y !== undefined && sh.dy) tag = tag.replace(/(\sy=)("|')[^"']*\2/, `$1"${y + sh.dy}"`);
    out += xml.slice(last, start) + tag;
    last = end;
  });
  return out + xml.slice(last);
}
