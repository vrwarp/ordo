/** Reading the parts of a file within limits, and the relationships between them. */
import type JSZip from 'jszip';
import { children, parseXml, rootOf } from '@ordo/pptx-scene/xml.ts';

/** Largest XML part read (real slide XML is tens of KB). */
export const MAX_PART_BYTES = 8 * 1024 * 1024;

type ZipStream = {
  on(event: 'data', fn: (chunk: Uint8Array) => void): ZipStream;
  on(event: 'error', fn: (e: Error) => void): ZipStream;
  on(event: 'end', fn: () => void): ZipStream;
  pause(): ZipStream;
  resume(): ZipStream;
};

/**
 * A part's bytes, or undefined when it is missing or inflates past `limit` (counted while inflating: the
 * size a zip entry declares is the deck's own claim).
 */
export async function readBytes(
  zip: JSZip,
  name: string,
  limit: number,
  /** Return the first `limit` bytes instead of nothing when the part is longer. */
  head = false,
): Promise<Uint8Array | undefined> {
  const f = zip.file(name);
  if (!f) return undefined;
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let done = false;
    // JSZip's streaming reader (documented, missing from its type declarations).
    const s = (f as unknown as { internalStream(type: 'uint8array'): ZipStream }).internalStream(
      'uint8array',
    );
    const finish = () => {
      const out = new Uint8Array(Math.min(total, limit));
      let o = 0;
      for (const c of chunks) {
        const n = Math.min(c.length, out.length - o);
        out.set(c.subarray(0, n), o);
        o += n;
      }
      resolve(out);
    };
    s.on('data', (chunk: Uint8Array) => {
      if (done) return;
      total += chunk.length;
      chunks.push(chunk);
      if (total > limit) {
        done = true;
        s.pause();
        if (head) finish();
        else resolve(undefined);
      }
    });
    s.on('error', (e: Error) => {
      if (!done) {
        done = true;
        reject(e);
      }
    });
    s.on('end', () => {
      if (done) return;
      done = true;
      finish();
    });
    s.resume();
  });
}

export async function readText(
  zip: JSZip,
  name: string,
  limit = MAX_PART_BYTES,
): Promise<string | undefined> {
  const b = await readBytes(zip, name, limit);
  return b && new TextDecoder().decode(b);
}
export const PART_RE = /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/;

/** Bytes of a slide, layout or master read to find its background (`p:bg` comes first in `p:cSld`). */
const PART_HEAD_BYTES = 16 * 1024;

/** The start of a part, as text. */
export async function partHead(zip: JSZip, name: string): Promise<string | undefined> {
  const b = await readBytes(zip, name, PART_HEAD_BYTES, true);
  return b && new TextDecoder().decode(b);
}

/** A relationship's target by id, as a zip path. */
export async function relById(
  part: string,
  id: string,
  read: (name: string) => Promise<string | undefined>,
): Promise<string | undefined> {
  const slash = part.lastIndexOf('/');
  const relsPath = `${part.slice(0, slash)}/_rels/${part.slice(slash + 1)}.rels`;
  const xml = await read(relsPath);
  if (xml === undefined) return undefined;
  const rel = children(rootOf(parseXml(xml, relsPath)), 'Relationship').find((r) => r.attrs.Id === id);
  if (!rel?.attrs.Target || rel.attrs.TargetMode === 'External') return undefined;
  return resolvePath(part.slice(0, slash), decodePart(rel.attrs.Target));
}

/** A path from directory `dir` to `to` (both zip paths), as a relationship target. */
export function relativePath(dir: string, to: string): string {
  const a = dir.split('/').filter(Boolean);
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

/** A part name or relationship target with its %-escapes decoded; as written when they are malformed. */
export function decodePart(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function relsOf(part: string): string {
  const slash = part.lastIndexOf('/');
  return `${part.slice(0, slash)}/_rels/${part.slice(slash + 1)}.rels`;
}

/** A start tag's attributes as written (`name="value"` pairs). */
export function tagAttrs(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) out.set(m[1]!, m[2]!);
  return out;
}

/** The part a relationship of `type` (the last segment of its Type URI) points to, as a zip path. */
export async function relTarget(zip: JSZip, part: string, type: string): Promise<string | undefined> {
  const slash = part.lastIndexOf('/');
  const relsPath = `${part.slice(0, slash)}/_rels/${part.slice(slash + 1)}.rels`;
  const xml = await readText(zip, relsPath);
  if (xml === undefined) return undefined;
  const root = rootOf(parseXml(xml, relsPath));
  const rel = children(root, 'Relationship').find((r) => (r.attrs.Type ?? '').endsWith(`/${type}`));
  const target = rel?.attrs.Target;
  if (!target || rel?.attrs.TargetMode === 'External') return undefined;
  return resolvePath(part.slice(0, slash), target);
}

export function resolvePath(dir: string, target: string): string {
  const parts = target.startsWith('/') ? [] : dir.split('/');
  for (const seg of target.replace(/^\/+/, '').split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}
