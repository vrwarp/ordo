/**
 * C4 (track B), the operator's parse with the deck's embedded faces: the request's `embeddedFonts` (the hub's
 * `decodesFontsHere`) reaches the worker message and the parse (with the font decode worker's `decode`); only then are
 * other decks' scoped faces left out of the faces the parse may measure with (the 0.14.0 parity bug, OQ4). A parse that
 * gave up on the faces answers an error, and the deck goes to the hub with that reason.
 */
import type { Font } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportIn, ImportOut } from '../workers/import.worker.ts';
import {
  clientScene,
  faceFiles,
  type ParseRequest,
  resetImportParse,
  useImportParse,
  type WorkerFactory,
} from './pptxParse.ts';

const parsed = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('@ordo/importers/pptx-client.ts', () => ({
  parsePptxScene: async (...args: unknown[]) => {
    parsed.calls.push(args);
    return { scene: { listed: [{}] }, ms: 1 };
  },
}));
vi.mock('@ordo/importers/pptx-faces.ts', () => ({ loadDeckFaces: async () => undefined }));

const font = (o: Partial<Font>): Font => ({
  id: 'f',
  family: 'Carlito',
  weight: 400,
  style: 'normal',
  file: { hash: 'a'.repeat(64), bytes: 1, mime: 'font/ttf', path: 'fonts/x.ttf' },
  source: 'bundled',
  ...o,
});
const FONTS = [
  font({}),
  font({
    id: 's',
    family: 'Other Deck Face',
    scope: 'pres-1',
    embed: { fsType: 0, subset: false },
    source: 'upload',
  }),
];

type Fake = ReturnType<WorkerFactory> & { posted: ImportIn[]; send(m: ImportOut): void };
function fake(answer: (w: Fake) => void): { factory: WorkerFactory; workers: Fake[] } {
  const workers: Fake[] = [];
  const factory: WorkerFactory = () => {
    const w = {
      posted: [] as ImportIn[],
      onmessage: null,
      onerror: null,
      postMessage(m: ImportIn) {
        w.posted.push(m);
        answer(w as Fake);
      },
      terminate() {},
      send(m: ImportOut) {
        w.onmessage?.call(w as unknown as Worker, { data: m } as MessageEvent<ImportOut>);
      },
    } as unknown as Fake;
    workers.push(w);
    return w;
  };
  return { factory, workers };
}
const req = (o: Partial<ParseRequest> = {}): ParseRequest => ({
  file: new Blob(['deck']),
  name: 'Sunday.pptx',
  extendBackgrounds: true,
  libreoffice: false,
  fonts: FONTS,
  live: false,
  ...o,
});

beforeEach(() => resetImportParse());

describe('faceFiles', () => {
  it('keeps every row as in 0.14.0 unless told to drop scoped ones (B on)', () => {
    expect(faceFiles(FONTS).map((f) => f.family)).toEqual(['Carlito', 'Other Deck Face']);
    expect(faceFiles(FONTS, { dropScoped: false }).map((f) => f.family)).toEqual([
      'Carlito',
      'Other Deck Face',
    ]);
    expect(faceFiles(FONTS, { dropScoped: true }).map((f) => f.family)).toEqual(['Carlito']);
  });
  it('gives the unicode-range of a font match only, as the hub lists it to its own parse', () => {
    const range = { unicodeRange: 'U+0-FF' };
    const match = font({ id: 'm', family: 'Avenir', standIn: { family: 'Geom', weight: 300 }, ...range });
    const faces = faceFiles([match, font(range)]);
    expect(faces.map((f) => [f.family, f.unicodeRange])).toEqual([
      ['Carlito', undefined],
      ['Avenir', 'U+0-FF'],
    ]);
    expect(faces[0]).not.toHaveProperty('unicodeRange');
  });
});

describe('the request’s embeddedFonts reaches the worker message', () => {
  it('true: embeddedFonts in the message, scoped rows left out of the faces', async () => {
    const { factory, workers } = fake((w) =>
      w.send({ t: 'done', scene: new ArrayBuffer(2), ms: 1, slides: 1 }),
    );
    await clientScene(req({ embeddedFonts: true }), { worker: factory });
    expect(workers[0]!.posted[0]).toMatchObject({ embeddedFonts: true });
    expect(workers[0]!.posted[0]!.faces.map((f) => f.family)).toEqual(['Carlito']);
  });
  it('absent or false: the message of 0.14.0 (no field, every row)', async () => {
    for (const embeddedFonts of [undefined, false]) {
      const { factory, workers } = fake((w) =>
        w.send({ t: 'done', scene: new ArrayBuffer(2), ms: 1, slides: 1 }),
      );
      await clientScene(req(embeddedFonts === undefined ? {} : { embeddedFonts }), { worker: factory });
      expect(workers[0]!.posted[0]).not.toHaveProperty('embeddedFonts');
      expect(workers[0]!.posted[0]!.faces.map((f) => f.family)).toEqual(['Carlito', 'Other Deck Face']);
    }
  });
  it('a parse that gave up on the faces goes to the hub as failed, with that detail', async () => {
    const { factory } = fake((w) =>
      w.send({ t: 'error', message: 'embedded fonts: the time budget ran out' }),
    );
    expect(await clientScene(req({ embeddedFonts: true }), { worker: factory })).toBeUndefined();
    expect(useImportParse.getState().hub.failed).toBe(1);
    expect(useImportParse.getState().last).toMatchObject({
      outcome: 'failed',
      detail: 'embedded fonts: the time budget ran out',
    });
  });
});

describe('the import worker hands the faces’ decode to the parse only when asked', () => {
  const posted: unknown[] = [];
  const self = { postMessage: (m: unknown) => void posted.push(m), onmessage: undefined as unknown };
  afterEach(() => {
    vi.unstubAllGlobals();
    posted.length = 0;
    parsed.calls.length = 0;
  });
  async function post(message: Partial<ImportIn>) {
    vi.stubGlobal('self', self);
    vi.resetModules();
    await import('../workers/import.worker.ts');
    const handler = self.onmessage as (ev: { data: ImportIn }) => Promise<void>;
    await handler({
      data: {
        t: 'parse',
        file: new Blob([]),
        extendBackgrounds: true,
        libreoffice: true,
        faces: [],
        ...message,
      },
    });
  }
  it('embeddedFonts: true gives the parse a decode; absent gives none', async () => {
    await post({ embeddedFonts: true });
    const withIt = parsed.calls[0]![1] as { embeddedFonts?: { decode: unknown } };
    expect(typeof withIt.embeddedFonts?.decode).toBe('function');
    await post({});
    expect(parsed.calls[1]![1]).not.toHaveProperty('embeddedFonts');
  });
});

describe('font matches measure tables as on the hub: after the real faces, only while their family has none', () => {
  const match = font({ id: 'm', family: 'Avenir', standIn: { family: 'Geom', weight: 300 } });
  const names = (fonts: Font[], dropScoped = false) => faceFiles(fonts, { dropScoped }).map((f) => f.family);

  it('last, whatever the library’s order; the face’s fields are the ordinary ones', () => {
    expect(names([match, ...FONTS])).toEqual(['Carlito', 'Other Deck Face', 'Avenir']);
    expect(names([match, ...FONTS], true)).toEqual(['Carlito', 'Avenir']);
    expect(Object.keys(faceFiles([match])[0]!)).toEqual(['family', 'weight', 'italic', 'url']);
  });

  it('left out beside the real font; a deck’s own face does not count as one', () => {
    expect(names([match, font({ family: 'AVENIR' })])).toEqual(['AVENIR']);
    expect(names([match, font({ family: 'Avenir', scope: 'p' })], true)).toEqual(['Avenir']);
  });
});
