import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOriginal, originalOf, pptxEnding } from '../src/lib/originalFile.ts';

const HASH = 'a'.repeat(64);
const MAIN = 'application/vnd.openxmlformats-officedocument.presentationml';
const MACRO = 'application/vnd.ms-powerpoint';

/** A ZIP as other programs write one: `writeZip` only stores. The checksums are left out, since nothing here reads them. */
async function deck(type: string, compress = true, comment = ''): Promise<Blob> {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of [
    ['ppt/presentation.xml', '<p/>'],
    [
      '[Content_Types].xml',
      `<Types><Override PartName="/ppt/presentation.xml" ContentType="${type}"/></Types>`,
    ],
  ] as const) {
    const data = compress ? deflateRawSync(text) : Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(compress ? 8 : 0, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(text.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(name), data);
    list.push(c, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(Buffer.concat(list).length, 12);
  end.writeUInt32LE(at, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Blob([Buffer.concat([...parts, ...list, end, Buffer.from(comment)])]);
}

describe('the file a deck was imported from', () => {
  it('is known for a PowerPoint file and a PDF, and for nothing else', () => {
    expect(originalOf({ source: { kind: 'pptx', fileId: HASH } })).toEqual({ kind: 'pptx', hash: HASH });
    expect(originalOf({ source: { kind: 'pdf', fileId: HASH } })).toEqual({ kind: 'pdf', hash: HASH });
    expect(originalOf({ source: { kind: 'pptx' } })).toBeUndefined();
    expect(originalOf({ source: { kind: 'manual' } })).toBeUndefined();
    expect(originalOf({})).toBeUndefined();
  });

  it.each([
    [`${MAIN}.presentation.main+xml`, 'pptx'],
    [`${MAIN}.slideshow.main+xml`, 'ppsx'],
    [`${MAIN}.template.main+xml`, 'potx'],
    [`${MACRO}.presentation.macroEnabled.main+xml`, 'pptm'],
    [`${MACRO}.slideshow.macroEnabled.main+xml`, 'ppsm'],
    [`${MACRO}.template.macroEnabled.main+xml`, 'potm'],
  ])('%s is a .%s', async (type, ending) => {
    expect(await pptxEnding(await deck(type))).toBe(ending);
    expect(await pptxEnding(await deck(type, false, 'a comment at the end'))).toBe(ending);
  });

  it('is called .pptx when it cannot be read', async () => {
    expect(await pptxEnding(new Blob([]))).toBe('pptx');
    expect(await pptxEnding(new Blob(['x'.repeat(100_000)]))).toBe('pptx');
    const whole = await deck(`${MAIN}.slideshow.main+xml`);
    expect(await pptxEnding(whole.slice(40))).toBe('pptx');
  });
});

describe('downloading it', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answers = (r: () => Response | Promise<never>) => vi.stubGlobal('fetch', async () => r());

  it('gives the same bytes and says how far it is', async () => {
    answers(() => new Response('0123456789', { headers: { 'content-length': '10' } }));
    const told: number[] = [];
    const b = await fetchOriginal('/f', (f) => told.push(f));
    expect(await b.text()).toBe('0123456789');
    expect(told.at(-1)).toBe(1);
  });

  it('says why it could not', async () => {
    answers(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(fetchOriginal('/f', () => undefined)).rejects.toThrow(/hub doesn’t answer/);
    answers(() => new Response('', { status: 404 }));
    await expect(fetchOriginal('/f', () => undefined)).rejects.toThrow(/no longer has/);
    answers(() => new Response('', { status: 500 }));
    await expect(fetchOriginal('/f', () => undefined)).rejects.toThrow(/couldn’t send/);
  });
});
