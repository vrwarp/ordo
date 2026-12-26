import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { type PictureInputs, pictureSource, prerenderKey, standbyId } from './prerender.ts';
import type { Slide } from './schemas.ts';
import { visibleFonts } from './standins.ts';

/*
 * B3 embedded fonts and the picture key (plan §4.2 fix 1): the key's font scope is the presentation's id ONLY when a
 * deck-embedded face of that presentation is in the slide's chain families; otherwise '' and the key is today's, byte
 * for byte, whatever the switch. Another deck's embedded face never changes a key; this deck's does (a re-import that
 * replaces it makes a new picture). The stand-by id leaves fonts out (design/29 Q11: the older picture stands in
 * until the new one is baked; nothing is drawn live because of it).
 */

const slide = (family = 'Montserrat'): Slide =>
  ({
    id: 's',
    objects: [
      {
        id: 't',
        type: 'text',
        box: { x: 100, y: 100, w: 800, h: 200, rotation: 0 },
        text: 'Embedded',
        style: { ...DEFAULT_LYRIC_STYLE, fontFamily: family },
        opacity: 1,
      },
    ],
    notes: '',
  }) as unknown as Slide;

const LIBRARY = [
  { family: 'Montserrat', file: { hash: 'lib-montserrat' } },
  { family: 'Inter', file: { hash: 'inter' } },
];
/**
 * The key of today's build for `slide()` with `LIBRARY` (recorded at S0 9bc46fa, before scoped faces existed;
 * re-recorded at PRERENDER_VERSION 2, owner 2026-12-24).
 */
const TODAY = '6113ca838df228823a86a799140e69bdd4c8c473e0b8d5b56880367792b063d1';

const inputs = (over: Partial<PictureInputs> = {}): PictureInputs => ({
  mediaFile: () => undefined,
  fonts: LIBRARY,
  ...over,
});
const key = (i: PictureInputs, s = slide()) => prerenderKey(pictureSource(s, [], i));

describe('picture keys and deck-embedded faces (B3 fonts, plan §4.2 fix 1)', () => {
  it('today: no scope, library faces only', () => {
    expect(key(inputs())).toBe(TODAY);
  });

  it('the text paint fields are part of the key: a picture without them never stands for one with them', () => {
    const styled = (extra: object) => {
      const s = slide();
      const objects = s.objects.map((o) =>
        o.type === 'text' ? { ...o, style: { ...o.style, ...extra } } : o,
      );
      return key(inputs(), { ...s, objects } as Slide);
    };
    const outline = { width: 2, color: { r: 0, g: 0, b: 0, a: 1 } };
    const keys = [
      styled({}),
      styled({ paintSpan: 'text' }),
      styled({ overflow: 'clip' }),
      styled({ outline }),
      styled({ outline: { ...outline, join: 'miter' } }),
      styled({ outline: { ...outline, cast: true } }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('switch on, a deck without embedded faces in its chain: today’s key byte for byte', () => {
    // The hub lists other decks' faces, and this deck's face of a family the slide does not use.
    const fonts = [
      ...LIBRARY,
      { family: 'Montserrat', file: { hash: 'other-deck' }, scope: 'Q' },
      { family: 'Lobster', file: { hash: 'p-lobster' }, scope: 'P' },
    ];
    expect(key(inputs({ fonts, scope: 'P' }))).toBe(TODAY);
    expect(pictureSource(slide(), [], inputs({ fonts, scope: 'P' })).fonts.scope).toBe('');
  });

  it('this deck’s embedded face of a chain family changes the key and names the scope', () => {
    const fonts = [...LIBRARY, { family: 'Montserrat', file: { hash: 'p-montserrat' }, scope: 'P' }];
    const src = pictureSource(slide(), [], inputs({ fonts, scope: 'P' }));
    expect(src.fonts.scope).toBe('P');
    expect(src.fonts.faces.montserrat).toEqual(['lib-montserrat', 'p-montserrat']);
    expect(prerenderKey(src)).not.toBe(TODAY);
    // A re-import that replaced the face: another key.
    const replaced = [...LIBRARY, { family: 'Montserrat', file: { hash: 'p-montserrat-2' }, scope: 'P' }];
    expect(key(inputs({ fonts: replaced, scope: 'P' }))).not.toBe(prerenderKey(src));
    // The same faces seen from another presentation: today's key.
    expect(key(inputs({ fonts, scope: 'Q' }))).toBe(TODAY);
  });

  it('switch off (the hub lists no scoped face, scope as given): today’s key', () => {
    expect(key(inputs({ scope: 'P' }))).toBe(TODAY);
  });

  it('the stand-by id leaves fonts out: the older picture stands in until the new one is baked (Q11)', () => {
    const fonts = [...LIBRARY, { family: 'Montserrat', file: { hash: 'p-montserrat' }, scope: 'P' }];
    expect(standbyId(pictureSource(slide(), [], inputs({ fonts, scope: 'P' })))).toBe(
      standbyId(pictureSource(slide(), [], inputs())),
    );
  });

  it('a font match changes only the keys of slides that name its family, and its removal brings the old key back', () => {
    const match = [
      { family: 'Avenir', file: { hash: 'geom-300' }, standIn: { family: 'Geom', weight: 300 } },
      { family: 'Avenir', file: { hash: 'nunito-800' }, standIn: { family: 'Nunito Sans', weight: 800 } },
    ];
    const matched = inputs({ fonts: visibleFonts([...LIBRARY, ...match]) });
    expect(key(matched)).toBe(TODAY);
    const avenir = slide('Avenir');
    expect(key(matched, avenir)).not.toBe(key(inputs(), avenir));
    expect(key(inputs({ fonts: visibleFonts([...LIBRARY]) }), avenir)).toBe(key(inputs(), avenir));
    // The real font hides the match: the key is the one of a library that never had it.
    // The same file drawn at another size is another picture.
    const sized = LIBRARY.map((f) => ({ ...f, scale: 0.94 }));
    expect(key(inputs({ fonts: sized }))).not.toBe(key(inputs({ fonts: LIBRARY })));
    const real = { family: 'avenir', file: { hash: 'avenir-real' } };
    expect(key(inputs({ fonts: visibleFonts([...LIBRARY, ...match, real]) }), avenir)).toBe(
      key(inputs({ fonts: [...LIBRARY, real] }), avenir),
    );
  });
});
