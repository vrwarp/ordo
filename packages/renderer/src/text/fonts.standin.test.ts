import { DEFAULT_FONT } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  type FaceLike,
  type FontChange,
  type FontFile,
  FontResolver,
  type FontResolverOptions,
  faceKey,
  internalFamilyName,
  standInFields,
} from './fonts.ts';
import type { FaceRequest } from './types.ts';

/*
 * Font matches (`Font.standIn`): the matched face is registered under the missing family's name, so its text draws
 * with it first, in both profiles, with the string order unchanged. Text in any other family keeps its font string
 * byte for byte, and a match that leaves the list stops drawing, which no other face does.
 */

const BLANK = '"o-blank-01234567"';
const PROFILES: [string, FontResolverOptions][] = [
  ['live', {}],
  ['bake', { profile: 'bake', blank: { family: BLANK } }],
];

function setup(options: FontResolverOptions = {}) {
  const set = new Set<FaceLike>();
  /** Files whose read waits until released. */
  const gates = new Map<string, Promise<void>>();
  const r = new FontResolver(
    {
      set: { add: (f) => set.add(f), delete: (f) => set.delete(f) },
      async data(f) {
        await gates.get(f.hash);
        return new ArrayBuffer(1);
      },
      face: () => ({ load: async () => undefined }),
      timer: () => () => undefined,
    },
    options,
  );
  const changes: FontChange[] = [];
  r.onChange((c) => changes.push(c));
  return { r, set, gates, changes };
}

const face = (family: string, hash: string, weight = 400, extra: Partial<FontFile> = {}): FontFile => ({
  family,
  weight,
  style: 'normal',
  hash,
  ...extra,
});
const LIBRARY = [face(DEFAULT_FONT, 'inter'), face('Liberation Sans', 'lib'), face('Acme', 'acme')];
const AVENIR = [
  face('Avenir', 'geom300', 400, { standIn: true, substitute: true }),
  face('Avenir', 'nunito800', 900, { standIn: true, substitute: true }),
];
const GEORGIA = face('Georgia', 'gelasio', 400, { standIn: true });

const req = (family: string, over: Partial<FaceRequest> = {}): FaceRequest => ({
  family,
  fallbacks: [],
  weight: 400,
  italic: false,
  smallCaps: false,
  sizePx: 48,
  script: '',
  ...over,
});

describe('standInFields', () => {
  it('adds nothing for a font of its own, and `substitute` only for other widths', () => {
    expect(standInFields({ family: 'Avenir' })).toEqual({});
    expect(Object.keys(standInFields({ family: 'Avenir', standIn: undefined }))).toEqual([]);
    expect(standInFields({ family: 'Avenir', standIn: { family: 'Geom', weight: 300 } })).toEqual({
      standIn: true,
      substitute: true,
    });
    expect(
      Object.keys(standInFields({ family: 'georgia', standIn: { family: 'Gelasio', weight: 400 } })),
    ).toEqual(['standIn']);
    // the font itself, from ordo's own copy: its line breaks are its own
    const adventor = { family: 'TeX Gyre Adventor', weight: 700 };
    expect(standInFields({ family: 'tex gyre adventor', standIn: adventor })).toEqual({ standIn: true });
    for (const [family, name] of [
      ['Century Gothic', 'TeX Gyre Adventor'],
      ['Yu Gothic UI', 'Selawik'],
    ] as const)
      expect(standInFields({ family, standIn: { family: name, weight: 400 } })).toEqual({
        standIn: true,
        substitute: true,
      });
  });

  it('joins a face key only when set', () => {
    expect(faceKey(face('X', 'h'))).toBe('h|400|normal|');
    expect(faceKey({ ...face('X', 'h'), standIn: false })).toBe('h|400|normal|');
    expect(faceKey(AVENIR[0]!)).toBe('geom300|400|normal||substitute|standin');
    expect(faceKey({ ...AVENIR[0]!, scale: 0.94 })).toBe('geom300|400|normal||substitute|standin|x0.94');
  });
});

describe('a match drawn at another size', () => {
  it('is registered with it (`size-adjust`), and only then', async () => {
    const got: [string, FontFaceDescriptors][] = [];
    const r = new FontResolver({
      set: { add: () => undefined, delete: () => undefined },
      data: async () => new ArrayBuffer(1),
      face: (name, _data, descriptors) => {
        got.push([name, descriptors]);
        return { load: async () => undefined };
      },
      timer: () => () => undefined,
    });
    const standIn = { family: 'Geist', weight: 400, scale: 0.94 };
    await r.sync([...LIBRARY, face('Aptos', 'geist', 400, standInFields({ family: 'Aptos', standIn }))]);
    expect(got.filter(([, d]) => 'sizeAdjust' in d).map(([, d]) => d)).toEqual([
      { weight: '400', style: 'normal', sizeAdjust: '94%' },
    ]);
    expect(got).toHaveLength(LIBRARY.length + 1);
  });
});

describe.each(PROFILES)('font strings with a match (%s profile)', (profile, options) => {
  const lib = internalFamilyName('', 'Liberation Sans', ['lib|400|normal|']);
  const inter = internalFamilyName('', DEFAULT_FONT, ['inter|400|normal|']);
  const tail = profile === 'bake' ? BLANK : '"Inter", "Segoe UI", Arial, sans-serif';

  it("changes only the family's own text", async () => {
    const without = setup(options).r;
    const withMatch = setup(options).r;
    await without.sync(LIBRARY);
    await withMatch.sync([...LIBRARY, ...AVENIR, GEORGIA]);
    const others = [
      req('Inter'),
      req('Acme', { weight: 700, italic: true }),
      req('Bebas Neue', { fallbacks: ['Liberation Sans'] }),
      req('Futura', { sizePx: 31.5 }),
      req('', { fallbacks: ['Acme'] }),
      req('Avenir Next', { script: 'Hang' }),
    ];
    for (const q of others) expect(withMatch.font(q), q.family).toBe(without.font(q));
    // The strings themselves, as they are without this feature.
    expect(withMatch.font(req('Bebas Neue', { fallbacks: ['Liberation Sans'] }))).toBe(
      `400 48px "${lib}", ${profile === 'bake' ? '' : '"Bebas Neue", '}"${inter}", ${tail}`,
    );
  });

  it('the match draws first and the name a computer may have installed is left out', async () => {
    const { r } = setup(options);
    const q = req('Avenir', { fallbacks: ['Liberation Sans'] });
    await r.sync(LIBRARY);
    const before = `400 48px "${lib}", ${profile === 'bake' ? '' : '"Avenir", '}"${inter}", ${tail}`;
    expect(r.font(q)).toBe(before);
    await r.sync([...LIBRARY, ...AVENIR]);
    const own = internalFamilyName('', 'Avenir', AVENIR.map(faceKey));
    expect(r.font(q)).toBe(`400 48px "${own}", "${lib}", "${inter}", ${tail}`);
    expect(r.metricMatch('Avenir', ['Liberation Sans'])).toBe(false);
    await r.sync([...LIBRARY, ...AVENIR, GEORGIA]);
    expect(r.metricMatch('Georgia', [])).toBe(true);
    // Removed: the string of before, faces gone, and the sync says so.
    const res = await r.sync(LIBRARY);
    expect(r.font(q)).toBe(before);
    expect(res.ready.sort()).toEqual(['avenir', 'georgia']);
  });
});

describe('a match that leaves the list', () => {
  it('stops drawing at once: its faces are removed and the change announced', async () => {
    const { r, set, changes } = setup();
    await r.sync([...LIBRARY, ...AVENIR, GEORGIA]);
    expect(set.size).toBe(LIBRARY.length + 3);
    const g = r.generation;
    changes.length = 0;
    await r.sync(LIBRARY);
    expect(set.size).toBe(LIBRARY.length);
    expect(r.isLoaded('Avenir')).toBe(false);
    expect(r.isLoaded('Georgia')).toBe(false);
    expect(r.generation).toBe(g + 2);
    expect(changes).toEqual([
      { families: ['avenir'], late: false },
      { families: ['georgia'], late: false },
    ]);
    // Nothing is left to undraw, and adding it again draws under a name never used before.
    expect((await r.sync(LIBRARY)).ready).toEqual([]);
    expect(r.generation).toBe(g + 2);
    await r.sync([...LIBRARY, GEORGIA]);
    expect(r.nameOf('Georgia')).not.toBe(internalFamilyName('', 'Georgia', [faceKey(GEORGIA)]));
  });

  it('never starts drawing when it was removed while its file was still being read', async () => {
    const { r, set, gates } = setup();
    let open = () => {};
    gates.set('geom300', new Promise<void>((res) => (open = res)));
    const adding = r.sync([...LIBRARY, ...AVENIR]);
    await r.sync(LIBRARY);
    open();
    await adding;
    expect(r.isLoaded('Avenir')).toBe(false);
    expect(set.size).toBe(LIBRARY.length);
  });

  it('gives way to the real font under a new name', async () => {
    const { r, set } = setup();
    await r.sync([...LIBRARY, ...AVENIR]);
    await r.sync([...LIBRARY, face('Avenir', 'real')]);
    expect(r.nameOf('Avenir')).toBe(internalFamilyName('', 'Avenir', ['real|400|normal|']));
    expect(r.metricMatch('Avenir', [])).toBe(true);
    expect(set.size).toBe(LIBRARY.length + 1);
  });

  it("every other family keeps its faces: a library font, a substitute without the mark, a deck's own", async () => {
    const { r, set } = setup();
    const kept = [
      face('Acme', 'acme'),
      face('Corbel', 'inter', 400, { substitute: true }),
      face('Mixed', 'm1'),
      face('Mixed', 'm2', 700, { standIn: true }),
      face('Deck', 'd', 400, { scope: 'p1' }),
    ];
    await r.sync([...LIBRARY.slice(0, 2), ...kept]);
    const g = r.generation;
    const size = set.size;
    expect(await r.sync(LIBRARY.slice(0, 2))).toEqual({ loaded: 2, failed: [], ready: [] });
    for (const f of kept) expect(r.isLoaded(f.family, f.scope), f.family).toBe(true);
    expect(r.generation).toBe(g);
    expect(set.size).toBe(size);
  });
});
