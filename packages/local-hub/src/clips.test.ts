import type { Media, Presentation } from '@ordo/domain';
import { ClipError, ClipPlan, clipUses } from '@ordo/importers/pptx-clips.ts';
import { parsePptxScene } from '@ordo/importers/pptx-client.ts';
import { BoundedZip, zipSource } from '@ordo/importers/zip-bounded.ts';
import { clipKey } from '@ordo/pptx-scene/media.ts';
import type { Job, LibrarySnapshot } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { buildDeck, clipRels, imageRel, xfrm } from '../../pptx-scene/src/test-util.ts';
import { handle } from './index.ts';
import { setLocalHub } from './env.ts';

const mp4 = (n: number) => {
  const b = new Uint8Array(200).fill(n);
  b.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0]);
  return b;
};
const png = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);
const film = (part: string, trim = '') => ({
  rels: [imageRel('rIdP', 'poster.png'), ...clipRels('video', part, { embed: 'rIdE4', link: 'rIdL4' })],
  shapes:
    '<p:pic><p:nvPicPr><p:cNvPr id="4" name="Film"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr><p:cNvPicPr/>' +
    '<p:nvPr><a:videoFile r:link="rIdL4"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}">' +
    `<p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="rIdE4">${trim}</p14:media>` +
    '</p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rIdP"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
    `<p:spPr>${xfrm(914400, 914400, 6000000, 3000000, {})}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
});

/** Stored entries, as PowerPoint writes its videos; `deflated`: those packed. */
function zip(parts: ReadonlyMap<string, Uint8Array>, deflated: ReadonlySet<string> = new Set()): Blob {
  const local: BlobPart[] = [];
  const central: BlobPart[] = [];
  let at = 0;
  let dirBytes = 0;
  for (const [name, data] of parts) {
    const n = new TextEncoder().encode(name);
    const packed = deflated.has(name) ? new Uint8Array(deflateRawSync(data)) : data;
    const method = deflated.has(name) ? 8 : 0;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(8, method, true);
    h.setUint32(18, packed.length, true);
    h.setUint32(22, data.length, true);
    h.setUint16(26, n.length, true);
    local.push(h.buffer, n, packed as Uint8Array<ArrayBuffer>);
    const d = new DataView(new ArrayBuffer(46));
    d.setUint32(0, 0x02014b50, true);
    d.setUint16(10, method, true);
    d.setUint32(20, packed.length, true);
    d.setUint32(24, data.length, true);
    d.setUint16(28, n.length, true);
    d.setUint32(42, at, true);
    central.push(d.buffer, n);
    dirBytes += 46 + n.length;
    at += 30 + n.length + packed.length;
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, parts.size, true);
  e.setUint16(10, parts.size, true);
  e.setUint32(12, dirBytes, true);
  e.setUint32(16, at, true);
  return new Blob([...local, ...central, e.buffer]);
}

const deck = () =>
  buildDeck({
    slides: [
      film('one.mp4'),
      film('one.mp4', '<p14:trim st="1000" end="500"/>'),
      film('old.wmv'),
      film('one.mp4'),
    ],
    media: {
      'ppt/media/poster.png': png,
      'ppt/media/one.mp4': mp4(1),
      'ppt/media/old.wmv': mp4(2),
    },
  });

function hub(kept?: () => void) {
  let lib = {
    media: [],
    presentations: [],
    playlists: [],
    fonts: [],
    settings: { general: {} },
  } as unknown as LibrarySnapshot;
  const files = new Map<string, Blob>();
  const docs = new Map<string, unknown>();
  setLocalHub({
    library: async () => lib,
    save: async (n) => void (lib = n),
    getDoc: async <T>(k: string) => docs.get(k) as T | undefined,
    putDoc: async (k, v) => void docs.set(k, v),
    getFile: async (h) => files.get(h),
    putFile: async (h, b) => {
      kept?.();
      files.set(h, b);
    },
    deleteFile: async (h) => void files.delete(h),
    isSeed: () => false,
    site: (p) => new URL(p, 'http://x/'),
    away: true,
  });
  return { files, lib: () => lib };
}

const PLAYS = { ok: true as const, width: 640, height: 360, durationMs: 4000 };

describe('the clips of a PowerPoint without a hub (design/42 step 4)', () => {
  it('stores what plays, names the slide of what does not, and keeps the trimmed part it was given', async () => {
    const h = hub();
    const form = new FormData();
    form.set('file', new File([zip(deck())], 'Talk.pptx'));
    form.set(
      'clips',
      JSON.stringify([
        { key: 'ppt/media/one.mp4', try: PLAYS },
        {
          key: 'ppt/media/one.mp4#1000-500',
          try: { ...PLAYS, durationMs: 2500, trimmed: { startMs: 1000, endMs: 3500 } },
        },
        { key: 'ppt/media/old.wmv', try: { ok: false, why: 'this computer cannot play its format' } },
      ]),
    );
    form.set('clip:ppt/media/one.mp4#1000-500', new Blob(['the part'], { type: 'video/mp4' }));
    const r = await handle(new Request('http://x/api/v1/import/document', { method: 'POST', body: form }));
    const job = (await r.json()) as Job & { result: { notes: string[]; presentationId: string } };
    expect(job.error).toBeUndefined();
    const p = h.lib().presentations[0] as Presentation;
    const media = h.lib().media as Media[];
    const plays = p.sections[0]!.slides.map((s) =>
      s.objects.flatMap((o) =>
        o.type === 'image' && o.play ? [media.find((m) => m.id === o.play!.mediaId)?.name] : [],
      ),
    );
    expect(plays).toEqual([['Talk – slide 1 video'], ['Talk – slide 2 video'], [], ['Talk – slide 1 video']]);
    expect(media.find((m) => m.name === 'Talk – slide 2 video')).toMatchObject({
      kind: 'video',
      durationMs: 2500,
    });
    expect(job.result.notes.join('\n')).toContain(
      'slide 3: the video could not be imported (this computer cannot play its format): its poster is shown',
    );
    // The deck itself is kept, for the hub.
    expect(h.files.has(p.source!.fileId!)).toBe(true);
  });

  it('T5.8 a full disk: it is said, and nothing of the deck is in the library', async () => {
    const h = hub(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const form = new FormData();
    form.set('file', new File([zip(deck())], 'Talk.pptx'));
    const r = await handle(new Request('http://x/api/v1/import/document', { method: 'POST', body: form }));
    const said = (await r.json()) as { error?: { code: string; message: string } };
    expect(r.status).toBe(507);
    expect(said.error?.code).toBe('no_room');
    expect(h.lib().presentations).toEqual([]);
    expect(h.lib().media).toEqual([]);
  });

  it('T4.1 plans the same clips, names and warnings whoever stores them', async () => {
    const parse = await parsePptxScene(zip(deck()), { libreoffice: false });
    expect([...clipUses(parse.scene.slides).keys()].sort()).toEqual([
      'ppt/media/old.wmv',
      'ppt/media/one.mp4',
      'ppt/media/one.mp4#1000-500',
    ]);
    const run = async (id: (n: number) => string) => {
      const said: string[] = [];
      const names: string[] = [];
      const plan = new ClipPlan(
        {
          has: () => true,
          kindOf: () => 'video',
          async store(c) {
            if (c.part.endsWith('.wmv')) throw new ClipError('no');
            names.push(`${c.name} ${clipKey(c.part, c.trim)} ${c.more}`);
            return { id: id(names.length), created: true };
          },
        },
        { title: 'Talk', limit: 40, done: [], save: () => {}, warn: (m) => said.push(m), info: () => {} },
      );
      const { slides } = structuredClone(parse.scene);
      await plan.apply(
        slides.map((s) => ({
          index: s.index,
          slide: s.slide,
          clips: s.clips ?? [],
          picture: false,
          notes: [],
        })),
      );
      return { said, names };
    };
    const hubs = await run((n) => `hub-${n}`);
    expect(await run((n) => `here-${n}`)).toEqual(hubs);
    expect(hubs.names).toEqual([
      'Talk – slide 1 video ppt/media/one.mp4 true',
      'Talk – slide 2 video ppt/media/one.mp4#1000-500 false',
    ]);
    expect(hubs.said).toHaveLength(1);
  });

  it('T4.2 a clip of a large deck is a part of the file: none of its 500 MB is read', async () => {
    const size = 500 * 1024 * 1024;
    const small = zip(new Map([['ppt/media/film.mp4', mp4(3)]]));
    const head = 30 + 'ppt/media/film.mp4'.length;
    // The same file with a film of 500 MB that is made as it is read.
    const patch = async (at: number, sizeAt: number[]) => {
      const b = new Uint8Array(await small.slice(at).arrayBuffer());
      const v = new DataView(b.buffer);
      for (const s of sizeAt) v.setUint32(s, size, true);
      return b;
    };
    const first = new Uint8Array(await small.slice(0, head).arrayBuffer());
    const tail = await patch(head + 200, [20, 24]);
    new DataView(tail.buffer).setUint32(tail.length - 22 + 16, head + size, true);
    let read = 0;
    const at = (pos: number, len: number) => {
      const out = new Uint8Array(Math.max(0, Math.min(len, head + size + tail.length - pos)));
      for (let i = 0; i < out.length; i++) {
        const p = pos + i;
        out[i] = p < head ? first[p]! : p < head + size ? 7 : tail[p - head - size]!;
      }
      read += out.length;
      return out;
    };
    const z = await BoundedZip.open({
      size: head + size + tail.length,
      read: async (p, n) => at(p, n),
      stream: () => {
        throw new Error('read as a stream');
      },
      slice: (_p, n) =>
        ({ size: n, slice: (_a: number, b: number, type: string) => ({ size: b, type }) }) as never,
    });
    const film = await z.blob('ppt/media/film.mp4', 2 ** 31, 'video/mp4');
    expect(film).toMatchObject({ size, type: 'video/mp4' });
    expect(read).toBeLessThan(1024 * 1024);
  });

  it('a packed clip is counted as it is unpacked', async () => {
    const parts = new Map([['a.mp4', mp4(4)]]);
    const z = await BoundedZip.open(zipSource(zip(parts, new Set(['a.mp4']))));
    expect(new Uint8Array(await (await z.blob('a.mp4', 1000)).arrayBuffer())).toEqual(mp4(4));
    await expect(z.blob('a.mp4', 100)).rejects.toThrow(/larger than/);
  });
});
