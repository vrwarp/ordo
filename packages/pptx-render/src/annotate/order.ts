/** Which slides a file shows, and in what order. */
import type JSZip from 'jszip';
import { child, children, parseXml, rootOf, startTags, type XNode } from '@ordo/pptx-scene/xml.ts';
import { readBytes, readText, resolvePath } from './zip.ts';

/** Slides in presentation order (`p:sldIdLst`), as zip paths. */
export async function slideOrder(zip: JSZip, pres: XNode | undefined): Promise<string[]> {
  const xml = pres ? await readText(zip, 'ppt/_rels/presentation.xml.rels') : undefined;
  if (xml === undefined) return [];
  const rels = rootOf(parseXml(xml, 'ppt/_rels/presentation.xml.rels'));
  const byId = new Map(children(rels, 'Relationship').map((r) => [r.attrs.Id, r.attrs.Target]));
  const out: string[] = [];
  for (const id of children(child(pres, 'p:sldIdLst'), 'p:sldId')) {
    // The relationships namespace's prefix is the deck's choice; `r` is only the usual one.
    const rid = id.attrs['r:id'] ?? Object.entries(id.attrs).find(([k]) => k.endsWith(':id'))?.[1];
    const target = rid === undefined ? undefined : byId.get(rid);
    if (target) out.push(resolvePath('ppt', target));
  }
  return out;
}

/** The slides pptx-preview draws, in its order (see `previewOrder`). */
export async function previewSlides(zip: JSZip): Promise<string[]> {
  return previewOrder((await readText(zip, '[Content_Types].xml')) ?? '');
}

/**
 * The slides pptx-preview draws, in its order, from `[Content_Types].xml`: the slide parts it lists,
 * sorted by the first number in the part name (stable).
 */
export function previewOrder(contentTypes: string): string[] {
  const parts: { p: string; n: number; i: number }[] = [];
  for (const [start, end] of startTags(contentTypes, 'Override')) {
    const tag = contentTypes.slice(start, end);
    if (
      !/ContentType="application\/vnd\.openxmlformats-officedocument\.presentationml\.slide\+xml"/.test(tag)
    )
      continue;
    const p = /PartName="\/?([^"]*)"/.exec(tag)?.[1];
    if (p) parts.push({ p, n: Number(/(\d+)/.exec(p)?.[1] ?? 1), i: parts.length });
  }
  return parts.sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.p);
}

/** Where each drawn slide goes: its place among the presentation's shown slides, or -1. */
export async function shownOrder(
  zip: JSZip,
  pres: XNode | undefined,
  drawn: string[],
  signal?: AbortSignal,
): Promise<number[]> {
  const order = await slideOrder(zip, pres);
  if (!order.length || !drawn.length) return [];
  const isDrawn = new Set(drawn);
  const hidden = new Set<string>();
  for (const part of new Set(order)) {
    signal?.throwIfAborted();
    if (!isDrawn.has(part)) continue;
    const head = new TextDecoder().decode((await readBytes(zip, part, 4096, true)) ?? new Uint8Array());
    if (startTags(head, 'p:sld').some(([s, e]) => /\sshow="(0|false)"/.test(head.slice(s, e))))
      hidden.add(part);
  }
  return placeSlides(order, drawn, hidden);
}

/**
 * For each drawn slide, its place among the shown slides of the presentation's `order` (the first, when it
 * is listed twice), or -1 when it is hidden or not in the presentation. Sets and maps: a deck can list
 * tens of thousands of slides.
 */
export function placeSlides(order: string[], drawn: string[], hidden: Set<string>): number[] {
  const isDrawn = new Set(drawn);
  const place = new Map<string, number>();
  let n = 0;
  for (const part of order) {
    if (!isDrawn.has(part) || hidden.has(part)) continue;
    if (!place.has(part)) place.set(part, n);
    n++;
  }
  return drawn.map((part) => place.get(part) ?? -1);
}
