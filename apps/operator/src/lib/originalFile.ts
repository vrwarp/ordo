import type { Presentation } from '@ordo/domain';

/** The file a deck was imported from, as the hub keeps it; undefined for a deck made here. */
export function originalOf(
  p: Pick<Presentation, 'source'>,
): { kind: 'pptx' | 'pdf'; hash: string } | undefined {
  const s = p.source;
  return s?.fileId && (s.kind === 'pptx' || s.kind === 'pdf') ? { kind: s.kind, hash: s.fileId } : undefined;
}

/** What `[Content_Types].xml` calls the main part of each kind of PowerPoint file. */
const ENDINGS: readonly [string, string][] = [
  ['presentationml.slideshow.main+xml', 'ppsx'],
  ['presentationml.template.main+xml', 'potx'],
  ['powerpoint.presentation.macroEnabled.main+xml', 'pptm'],
  ['powerpoint.slideshow.macroEnabled.main+xml', 'ppsm'],
  ['powerpoint.template.macroEnabled.main+xml', 'potm'],
];
const TYPES = '[Content_Types].xml';
/** The list of a deck with thousands of parts is well under this. */
const TYPES_MAX = 4_000_000;

/**
 * The ending a PowerPoint file needs. The hub keeps every kind as "pptx", and PowerPoint does not open a show, a template or
 * a macro deck under that name. A file that cannot be read here is called .pptx.
 */
export async function pptxEnding(file: Blob): Promise<string> {
  const xml = await contentTypes(file).catch(() => undefined);
  return ENDINGS.find(([type]) => xml?.includes(type))?.[1] ?? 'pptx';
}

/** Read from the end of the file and one part of it: the rest, which may be a gigabyte, is not touched. */
async function contentTypes(file: Blob): Promise<string | undefined> {
  const view = async (from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer());
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = await view(tailAt, file.size);
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) return undefined;
  const size = tail.getUint32(e + 12, true);
  const start = tail.getUint32(e + 16, true);
  if (size > 50_000_000 || start + size > file.size) return undefined;
  const dir = await view(start, start + size);
  const dec = new TextDecoder();
  for (let o = 0; o + 46 <= dir.byteLength && dir.getUint32(o, true) === 0x02014b50; ) {
    const nameLen = dir.getUint16(o + 28, true);
    if (dec.decode(new Uint8Array(dir.buffer, o + 46, nameLen)) === TYPES) {
      const at = dir.getUint32(o + 42, true);
      const local = await view(at, at + 30);
      const from = at + 30 + local.getUint16(26, true) + local.getUint16(28, true);
      const part = file.slice(from, from + dir.getUint32(o + 20, true));
      return textOf(dir.getUint16(o + 10, true) ? inflated(part) : part.stream());
    }
    o += 46 + nameLen + dir.getUint16(o + 30, true) + dir.getUint16(o + 32, true);
  }
  return undefined;
}

const inflated = (part: Blob) => part.stream().pipeThrough(new DecompressionStream('deflate-raw'));

/** The beginning of a stream as text, at most `TYPES_MAX` bytes: a small part can unpack into a huge one. */
async function textOf(s: ReadableStream<Uint8Array>): Promise<string> {
  const r = s.getReader();
  const dec = new TextDecoder();
  let out = '';
  for (let n = 0; n < TYPES_MAX; ) {
    const { done, value } = await r.read();
    if (done) return out;
    n += value.length;
    out += dec.decode(value, { stream: true });
  }
  await r.cancel();
  return out;
}

/** The bytes under `url`, telling how far it is. Never whole in this page's memory: an import can be a gigabyte. */
export async function fetchOriginal(url: string, tell: (frac: number) => void): Promise<Blob> {
  const r = await fetch(url, { credentials: 'same-origin' }).catch(() => {
    throw new Error(
      'The original is kept on the hub, and the hub doesn’t answer. Try again when it’s connected.',
    );
  });
  if (r.status === 404) throw new Error('The hub no longer has this file.');
  if (!r.ok || !r.body) throw new Error('The hub couldn’t send this file.');
  const all = Number(r.headers.get('content-length'));
  let n = 0;
  const counted = r.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, c) {
        n += chunk.length;
        if (all > 0) tell(Math.min(1, n / all));
        c.enqueue(chunk);
      },
    }),
  );
  return new Response(counted).blob();
}
