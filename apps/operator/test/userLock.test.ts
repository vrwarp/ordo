/**
 * Follow-up 0.17.0 (docs/design/followup-0.17.0.md, "Data change", items 1 and 2): the pure lock helpers of
 * `ops/userLock.ts`. `userLockOf` reads the user's lock (`lock`, with an imported background locked when it has
 * none), `fixedBackground` names the backgrounds the canvas does not hit (BG_FIXED_ON), and `lockGuard` is the single
 * backstop `change()` runs (OBJECT_LOCK_ON). Every case injects its switches; the build's own are pinned last.
 */
import { Presentation, type SlideObject, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { BG_FIXED_ON, OBJECT_LOCK_ON } from '../src/views/editor/editorTools018.ts';
import { ungroup } from '../src/views/editor/ops/group.ts';
import {
  deletableIds,
  fixedBackground,
  heldIds,
  LOCK_REFUSAL,
  type LockExempt,
  lockedStayed,
  lockBadges,
  lockedBackgroundIds,
  lockGuard,
  lockToggleOf,
  placeableIds,
  reorderableIds,
  userLockOf,
  withLock,
} from '../src/views/editor/ops/userLock.ts';

const white = { r: 255, g: 255, b: 255, a: 1 };
const red = { r: 255, g: 0, b: 0, a: 1 };
const LOCKS = [undefined, 'all', 'position', 'none'] as const;
const ON = { objectLock: true, bgFixed: true };
const OFF = { objectLock: false, bgFixed: false };

const box = (x = 100, y = 100, w = 400, h = 200, rotation = 0) => ({ x, y, w, h, rotation });

function text(id: string, extra: Record<string, unknown> = {}): SlideObject {
  return {
    id,
    type: 'text',
    box: box(),
    text: 'Words',
    opacity: 1,
    style: {
      fontFamily: 'Inter',
      fontWeight: 400,
      fontStyle: 'normal',
      fontSizePx: 40,
      color: white,
      align: 'center',
      valign: 'middle',
      lineHeight: 1.2,
      letterSpacing: 0,
      padding: 0,
    },
    ...extra,
  } as SlideObject;
}

function shape(id: string, extra: Record<string, unknown> = {}): SlideObject {
  return {
    id,
    type: 'shape',
    box: box(),
    shape: 'rect',
    fill: red,
    opacity: 1,
    radius: 0,
    ...extra,
  } as SlideObject;
}

function image(id: string, extra: Record<string, unknown> = {}): SlideObject {
  return {
    id,
    type: 'image',
    box: box(),
    mediaId: 'm1',
    fit: 'contain',
    opacity: 1,
    radius: 0,
    ...extra,
  } as SlideObject;
}

const bg = { src: 'pptx', role: 'bg' } as const;

/** One deck of the given slides (each an id and its objects). */
function deck(...slides: [string, SlideObject[]][]): Presentation {
  return Presentation.parse({
    id: 'deck',
    title: 'Deck',
    kind: 'slides',
    sections: [
      { id: 'sec', label: 'Main', short: 'M', slides: slides.map(([id, objects]) => ({ id, objects })) },
    ],
  });
}

/** `p` with the objects of slide `slideId` replaced by `fn` of them. */
function edit(p: Presentation, slideId: string, fn: (objects: SlideObject[]) => SlideObject[]): Presentation {
  return {
    ...p,
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => (s.id === slideId ? { ...s, objects: fn(s.objects) } : s)),
    })),
  };
}

/** `p` with object `id` of slide `slideId` patched. */
function patch(
  p: Presentation,
  slideId: string,
  id: string,
  fn: (o: SlideObject) => SlideObject,
): Presentation {
  return edit(p, slideId, (objects) => objects.map((o) => (o.id === id ? fn(o) : o)));
}

const moved = (o: SlideObject): SlideObject => ({ ...o, box: { ...o.box, x: o.box.x + 10 } });

describe('userLockOf (the table of "Data change")', () => {
  it('reads each stored value, on a background and not, with OBJECT_LOCK_ON on', () => {
    const want: Record<string, [string | undefined, string | undefined]> = {
      // stored lock: [on a role 'bg' object, on any other]
      undefined: ['all', undefined],
      all: ['all', 'all'],
      position: ['position', 'position'],
      none: [undefined, undefined],
    };
    for (const lock of LOCKS) {
      const [onBg, other] = want[String(lock)] as [string | undefined, string | undefined];
      for (const make of [text, shape, image]) {
        expect(userLockOf(make('o', { lock, origin: bg }), ON), `${lock} bg`).toBe(onBg);
        expect(userLockOf(make('o', { lock }), ON), `${lock}`).toBe(other);
        expect(
          userLockOf(make('o', { lock, origin: { src: 'pptx', role: 'body' } }), ON),
          `${lock} body`,
        ).toBe(other);
      }
    }
  });
  it('is none for every object with OBJECT_LOCK_ON off (no `lock` is read)', () => {
    for (const lock of LOCKS) {
      for (const origin of [undefined, bg]) {
        expect(userLockOf(shape('o', { lock, origin }), { objectLock: false })).toBeUndefined();
        expect(userLockOf(shape('o', { lock, origin }), OFF)).toBeUndefined();
      }
    }
  });
  it('is independent of `locked`, the content mark on imported art', () => {
    expect(userLockOf(shape('o', { locked: true }), ON)).toBeUndefined();
    expect(userLockOf(shape('o', { locked: true, lock: 'position' }), ON)).toBe('position');
    expect(userLockOf(shape('o', { locked: false, origin: bg }), ON)).toBe('all');
  });
});

describe('fixedBackground (item 1)', () => {
  /** Every role 'bg' kind the importers and `unplace` write. */
  const KINDS: [string, SlideObject[]][] = [
    ['solid rect', [shape('bg', { origin: bg })]],
    [
      'gradient rect',
      [
        shape('bg', {
          origin: bg,
          gradient: {
            kind: 'linear',
            angle: 90,
            stops: [
              { at: 0, color: red },
              { at: 1, color: white },
            ],
          },
        }),
      ],
    ],
    [
      'extended-frame pair',
      [shape('bg1', { origin: bg }), shape('bg2', { origin: bg, box: box(-100, 0, 100, 1080) })],
    ],
    [
      'white rect plus picture',
      [
        shape('w', { origin: bg, fill: white }),
        image('pic', { origin: bg, crop: { l: 0.1, t: 0, r: 0, b: 0 } }),
      ],
    ],
    ['video poster', [image('poster', { origin: bg, play: { mediaId: 'clip' } })]],
    ['Pro7 backdrop', [shape('bd', { origin: { src: 'pro7', role: 'bg' } })]],
  ];

  it('with BG_FIXED_ON and OBJECT_LOCK_ON off: every role bg object, whatever `locked` and `lock` say', () => {
    const tools = { bgFixed: true, objectLock: false };
    for (const [name, objects] of KINDS) {
      for (const o of objects) {
        for (const locked of [undefined, true, false]) {
          for (const lock of LOCKS) {
            expect(
              fixedBackground({ ...o, locked, lock } as SlideObject, tools),
              `${name} ${locked} ${lock}`,
            ).toBe(true);
          }
        }
      }
    }
  });
  it('with both on: the role bg objects whose effective lock is all (absent or all), never position or none', () => {
    for (const [name, objects] of KINDS) {
      for (const o of objects) {
        for (const locked of [undefined, true, false]) {
          const at = (lock: (typeof LOCKS)[number]) =>
            fixedBackground({ ...o, locked, lock } as SlideObject, ON);
          expect([at(undefined), at('all'), at('position'), at('none')], `${name} ${locked}`).toEqual([
            true,
            true,
            false,
            false,
          ]);
        }
      }
    }
  });
  it('with BG_FIXED_ON off: never (a click on the backdrop selects it, as in 0.16.1), whatever OBJECT_LOCK_ON says', () => {
    for (const objectLock of [false, true]) {
      for (const [, objects] of KINDS) {
        for (const o of objects) {
          for (const lock of LOCKS) {
            expect(fixedBackground({ ...o, lock } as SlideObject, { bgFixed: false, objectLock })).toBe(
              false,
            );
          }
        }
      }
    }
  });
  it('is never true for an object that is not a background, locked or not', () => {
    for (const tools of [ON, { bgFixed: true, objectLock: false }]) {
      for (const lock of LOCKS) {
        for (const o of [
          shape('s', { lock }),
          shape('s', { lock, locked: true, origin: { src: 'pptx', role: 'decor' } }),
          image('i', { lock, origin: { src: 'pptx', role: 'picture' } }),
          text('t', { lock, origin: { src: 'pptx', role: 'title' } }),
        ]) {
          expect(fixedBackground(o, tools)).toBe(false);
        }
      }
    }
  });
});

describe('lockGuard (item 2, the change guard)', () => {
  const base = (lock?: 'all' | 'position' | 'none', extra: Record<string, unknown> = {}) =>
    deck(['s1', [shape('under'), text('L', { lock, ...extra }), shape('over', { box: box(600, 100) })]]);

  describe("refused for 'all'", () => {
    const p = base('all');
    const cases: [string, Presentation][] = [
      ['box', patch(p, 's1', 'L', moved)],
      ['rotation', patch(p, 's1', 'L', (o) => ({ ...o, box: { ...o.box, rotation: 15 } }))],
      ['text', patch(p, 's1', 'L', (o) => ({ ...o, text: 'Other' }) as SlideObject)],
      [
        'runs',
        patch(
          p,
          's1',
          'L',
          (o) => ({ ...(o as TextObject), runs: [{ start: 0, end: 5, fontWeight: 700 }] }) as TextObject,
        ),
      ],
      [
        'style',
        patch(
          p,
          's1',
          'L',
          (o) => ({ ...o, style: { ...(o as { style: object }).style, fontSizePx: 60 } }) as SlideObject,
        ),
      ],
      [
        'fill',
        patch(
          p,
          's1',
          'L',
          (o) =>
            ({
              ...o,
              style: { ...(o as { style: object }).style, fill: { color: red, radius: 0 } },
            }) as SlideObject,
        ),
      ],
      [
        'effects',
        patch(
          p,
          's1',
          'L',
          (o) =>
            ({
              ...o,
              style: { ...(o as { style: object }).style, shadow: { dx: 2, dy: 2, blur: 4, color: red } },
            }) as SlideObject,
        ),
      ],
      ['opacity', patch(p, 's1', 'L', (o) => ({ ...o, opacity: 0.5 }))],
      ['delete', edit(p, 's1', (objects) => objects.filter((o) => o.id !== 'L'))],
      ['bring forward', edit(p, 's1', ([a, l, b]) => [a, b, l] as SlideObject[])],
      ['send backward', edit(p, 's1', ([a, l, b]) => [l, a, b] as SlideObject[])],
      ['delete of its slide', deck(['s2', []])],
    ];
    for (const [name, after] of cases) {
      it(name, () => {
        expect(lockGuard(p, after, undefined, ON)).toBe(LOCK_REFUSAL);
      });
    }
    it('a shape: fill, outline and flip', () => {
      const q = deck(['s1', [shape('L', { lock: 'all' })]]);
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'L', (o) => ({ ...o, fill: white })),
          undefined,
          ON,
        ),
      ).toBe(LOCK_REFUSAL);
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'L', (o) => ({ ...o, stroke: { width: 2, color: white } })),
          undefined,
          ON,
        ),
      ).toBe(LOCK_REFUSAL);
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'L', (o) => ({ ...o, flipH: true })),
          undefined,
          ON,
        ),
      ).toBe(LOCK_REFUSAL);
    });
    it('an imported background with no `lock` is locked: moving or recolouring it is refused', () => {
      const q = deck(['s1', [shape('bg', { origin: bg }), text('t')]]);
      expect(lockGuard(q, patch(q, 's1', 'bg', moved), undefined, ON)).toBe(LOCK_REFUSAL);
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'bg', (o) => ({ ...o, fill: white })),
          undefined,
          ON,
        ),
      ).toBe(LOCK_REFUSAL);
    });
    it('unlocking and moving in one change is refused: the lock before the change governs', () => {
      expect(
        lockGuard(
          p,
          patch(p, 's1', 'L', (o) => moved({ ...o, lock: undefined })),
          undefined,
          ON,
        ),
      ).toBe(LOCK_REFUSAL);
    });
  });

  describe("for 'position'", () => {
    const p = base('position');
    const refused: [string, Presentation][] = [
      ['box', patch(p, 's1', 'L', moved)],
      ['resize', patch(p, 's1', 'L', (o) => ({ ...o, box: { ...o.box, w: 10 } }))],
      ['rotation', patch(p, 's1', 'L', (o) => ({ ...o, box: { ...o.box, rotation: 90 } }))],
      ['delete', edit(p, 's1', (objects) => objects.filter((o) => o.id !== 'L'))],
    ];
    for (const [name, after] of refused) {
      it(`refuses ${name}`, () => {
        expect(lockGuard(p, after, undefined, ON)).toBe(LOCK_REFUSAL);
      });
    }
    it('refuses flips', () => {
      const q = deck([
        's1',
        [image('L', { lock: 'position' }), shape('S', { lock: 'position', flipV: true })],
      ]);
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'L', (o) => ({ ...o, flipH: true })),
          undefined,
          ON,
        ),
      ).toBe(LOCK_REFUSAL);
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'L', (o) => ({ ...o, flipV: true })),
          undefined,
          ON,
        ),
      ).toBe(LOCK_REFUSAL);
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'S', (o) => ({ ...o, flipV: undefined })),
          undefined,
          ON,
        ),
      ).toBe(LOCK_REFUSAL);
    });
    const allowed: [string, Presentation][] = [
      ['text', patch(p, 's1', 'L', (o) => ({ ...o, text: 'Other' }) as SlideObject)],
      [
        'runs',
        patch(
          p,
          's1',
          'L',
          (o) => ({ ...(o as TextObject), runs: [{ start: 0, end: 5, fontStyle: 'italic' }] }) as TextObject,
        ),
      ],
      [
        'style',
        patch(
          p,
          's1',
          'L',
          (o) => ({ ...o, style: { ...(o as { style: object }).style, color: red } }) as SlideObject,
        ),
      ],
      ['opacity', patch(p, 's1', 'L', (o) => ({ ...o, opacity: 0.4 }))],
      ['bring forward', edit(p, 's1', ([a, l, b]) => [a, b, l] as SlideObject[])],
      ['send backward', edit(p, 's1', ([a, l, b]) => [l, a, b] as SlideObject[])],
    ];
    for (const [name, after] of allowed) {
      it(`allows ${name}`, () => {
        expect(lockGuard(p, after, undefined, ON)).toBeUndefined();
      });
    }
    it('allows a picture crop and replace inside the box', () => {
      const q = deck(['s1', [image('L', { lock: 'position' })]]);
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'L', (o) => ({ ...o, crop: { l: 0.2, t: 0, r: 0, b: 0 } })),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      expect(
        lockGuard(
          q,
          patch(q, 's1', 'L', (o) => ({ ...o, mediaId: 'm2' }) as SlideObject),
          undefined,
          ON,
        ),
      ).toBeUndefined();
    });
  });

  describe('allowed', () => {
    it('the lock and unlock themselves (they change only `lock`)', () => {
      const p = base();
      expect(
        lockGuard(
          p,
          patch(p, 's1', 'L', (o) => ({ ...o, lock: 'all' })),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      expect(
        lockGuard(
          p,
          patch(p, 's1', 'L', (o) => ({ ...o, lock: 'position' })),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      const all = base('all');
      expect(
        lockGuard(
          all,
          patch(all, 's1', 'L', ({ lock: _, ...o }) => o as SlideObject),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      expect(
        lockGuard(
          all,
          patch(all, 's1', 'L', (o) => ({ ...o, lock: 'position' })),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      const pos = base('position');
      expect(
        lockGuard(
          pos,
          patch(pos, 's1', 'L', (o) => ({ ...o, lock: 'all' })),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      // Unlock background: 'none' on a role bg object.
      const q = deck(['s1', [shape('bg', { origin: bg }), image('pic', { origin: bg })]]);
      const unlocked = edit(q, 's1', (objects) => objects.map((o) => ({ ...o, lock: 'none' as const })));
      expect(lockGuard(q, unlocked, undefined, ON)).toBeUndefined();
      // And once unlocked it is an ordinary object.
      expect(lockGuard(unlocked, patch(unlocked, 's1', 'bg', moved), undefined, ON)).toBeUndefined();
    });
    it("'background': the Background controls change role bg objects, not other locked ones", () => {
      const q = deck([
        's1',
        [shape('bg', { origin: bg }), image('pic', { origin: bg }), text('L', { lock: 'all' })],
      ]);
      const recoloured = patch(q, 's1', 'bg', (o) => ({ ...o, fill: white }));
      expect(lockGuard(q, recoloured, 'background', ON)).toBeUndefined();
      const removed = edit(q, 's1', (objects) => objects.filter((o) => o.origin?.role !== 'bg'));
      expect(lockGuard(q, removed, 'background', ON)).toBeUndefined();
      expect(lockGuard(q, patch(q, 's1', 'L', moved), 'background', ON)).toBe(LOCK_REFUSAL);
      // A locked object that is not a background stays guarded even when its slide's background changes with it.
      expect(lockGuard(q, patch(recoloured, 's1', 'L', moved), 'background', ON)).toBe(LOCK_REFUSAL);
    });
    it("'slide' and 'deck': whole-slide and deck-wide operations change anything", () => {
      const p = base('all');
      const changes = [
        deck(['s2', []]),
        edit(p, 's1', () => [text('L', { lock: 'all', text: 'Re-imported' })]),
        patch(
          p,
          's1',
          'L',
          (o) => ({ ...o, style: { ...(o as { style: object }).style, fontFamily: 'Other' } }) as SlideObject,
        ),
      ];
      for (const exempt of ['slide', 'deck'] satisfies LockExempt[]) {
        for (const after of changes) expect(lockGuard(p, after, exempt, ON)).toBeUndefined();
      }
    });
    it('whole-slide moves without an exemption: reordering, duplicating and adding slides', () => {
      const p = deck(['s1', [text('L', { lock: 'all' })]], ['s2', []]);
      const reordered = deck(['s2', []], ['s1', [text('L', { lock: 'all' })]]);
      expect(lockGuard(p, reordered, undefined, ON)).toBeUndefined();
      const dup = deck(
        ['s1', [text('L', { lock: 'all' })]],
        ['s1b', [text('L', { lock: 'all' })]],
        ['s2', []],
      );
      expect(lockGuard(p, dup, undefined, ON)).toBeUndefined();
    });
  });

  describe('never refused', () => {
    it('unlocked objects: any change, delete or reorder', () => {
      const p = base('all');
      expect(lockGuard(p, patch(p, 's1', 'over', moved), undefined, ON)).toBeUndefined();
      expect(
        lockGuard(
          p,
          patch(p, 's1', 'under', (o) => ({ ...o, fill: white })),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      expect(
        lockGuard(
          p,
          edit(p, 's1', (objects) => objects.filter((o) => o.id !== 'over')),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      // Objects added above or below a locked one leave its place among the others as it was.
      expect(
        lockGuard(
          p,
          edit(p, 's1', (objects) => [shape('new'), ...objects]),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      expect(
        lockGuard(
          p,
          edit(p, 's1', (objects) => [...objects, shape('new2')]),
          undefined,
          ON,
        ),
      ).toBeUndefined();
      // Two unlocked objects below it swapping places do not move it.
      const q = deck(['s1', [shape('a'), shape('b'), text('L', { lock: 'all' })]]);
      expect(
        lockGuard(
          q,
          edit(q, 's1', ([a, b, l]) => [b, a, l] as SlideObject[]),
          undefined,
          ON,
        ),
      ).toBeUndefined();
    });
    it('an id that repeats on another slide is guarded on its own slide only', () => {
      const p = deck(['s1', [text('L', { lock: 'all' })]], ['s2', [text('L')]]);
      expect(lockGuard(p, patch(p, 's2', 'L', moved), undefined, ON)).toBeUndefined();
      expect(lockGuard(p, patch(p, 's1', 'L', moved), undefined, ON)).toBe(LOCK_REFUSAL);
    });
    it('`locked` alone (the content mark) is not the guard’s business', () => {
      const p = deck(['s1', [shape('art', { locked: true })]]);
      expect(
        lockGuard(
          p,
          patch(p, 's1', 'art', (o) => ({ ...o, fill: white })),
          undefined,
          ON,
        ),
      ).toBeUndefined();
    });
    it('no deck before, or the same deck', () => {
      const p = base('all');
      expect(lockGuard(undefined, p, undefined, ON)).toBeUndefined();
      expect(lockGuard(p, p, undefined, ON)).toBeUndefined();
    });
    it('with OBJECT_LOCK_ON off: nothing, whatever `lock` says (0.16.1)', () => {
      for (const lock of LOCKS) {
        const p = base(lock);
        for (const after of [
          patch(p, 's1', 'L', moved),
          edit(p, 's1', (objects) => objects.filter((o) => o.id !== 'L')),
          deck(['s2', []]),
        ]) {
          expect(lockGuard(p, after, undefined, { objectLock: false })).toBeUndefined();
        }
      }
      const q = deck(['s1', [shape('bg', { origin: bg })]]);
      expect(lockGuard(q, patch(q, 's1', 'bg', moved), undefined, OFF)).toBeUndefined();
    });
  });
});

describe('which members of a selection a lock keeps (step 7, mixed selections)', () => {
  const g = (n: number) => ({ src: 'pptx', group: n }) as const;
  const objects = () => [
    shape('a'),
    shape('L', { lock: 'all' }),
    shape('P', { lock: 'position' }),
    shape('N', { lock: 'none' }),
    shape('g1', { origin: g(1) }),
    shape('g2', { lock: 'position', origin: g(1) }),
    shape('h1', { origin: g(2) }),
    shape('h2', { origin: g(2) }),
    shape('bg', { origin: bg }),
  ];
  const every = objects().map((o) => o.id);
  it('heldIds: the user-locked objects, and every member of a group with one (on the slide, selected or not)', () => {
    expect([...heldIds(objects(), every, ON)].sort()).toEqual(['L', 'P', 'bg', 'g1', 'g2']);
    expect([...heldIds(objects(), ['g1', 'h1', 'a'], ON)]).toEqual(['g1']);
  });
  it('placeableIds: what moves, resizes, aligns and gets the Transformer, in the order given', () => {
    expect(placeableIds(objects(), every, ON)).toEqual(['a', 'N', 'h1', 'h2']);
    expect(placeableIds(objects(), ['h2', 'a', 'L'], ON)).toEqual(['h2', 'a']);
  });
  it('deletableIds: what Delete takes (neither kind, Q5); a group member is deleted alone by its own lock', () => {
    expect(deletableIds(objects(), every, ON)).toEqual(['a', 'N', 'g1', 'h1', 'h2']);
  });
  it("reorderableIds: Lock ('all') stays in the stack, Lock position only moves (Q4)", () => {
    expect(reorderableIds(objects(), every, ON)).toEqual(['a', 'P', 'N', 'g1', 'g2', 'h1', 'h2']);
  });
  it('off: all of them, as 0.16.1', () => {
    expect(heldIds(objects(), every, OFF).size).toBe(0);
    for (const f of [placeableIds, deletableIds, reorderableIds])
      expect(f(objects(), every, OFF)).toEqual(every);
  });
  it('lockedStayed: the one toast of a mixed selection', () => {
    expect(lockedStayed(1)).toBe('1 locked object stayed');
    expect(lockedStayed(3)).toBe('3 locked objects stayed');
  });
  it('the guard lets Ungroup through: a locked member leaving its group is no edit of it', () => {
    const p = deck([
      's1',
      [
        shape('m1', { origin: g(4) }),
        shape('m2', { lock: 'all', origin: g(4) }),
        shape('o1', { origin: { src: 'ordo', group: 5 } }),
        shape('o2', { lock: 'all', origin: { src: 'ordo', group: 5 } }),
      ],
    ]);
    const q = ungroup(p, 's1', ['m1', 'm2', 'o1', 'o2']);
    expect(q).not.toBe(p);
    expect(lockGuard(p, q, undefined, ON)).toBeUndefined();
    // Any other change of its origin is still refused.
    expect(
      lockGuard(
        p,
        patch(p, 's1', 'm2', (o) => ({ ...o, origin: { src: 'pptx', group: 4, role: 'title' } })),
        undefined,
        ON,
      ),
    ).toBe(LOCK_REFUSAL);
  });
});

describe("the build's switches", () => {
  it('are the injected defaults of every helper', () => {
    const locked = shape('o', { lock: 'all' });
    const backdrop = shape('bg', { origin: bg });
    expect(userLockOf(locked)).toBe(OBJECT_LOCK_ON ? 'all' : undefined);
    expect(fixedBackground(backdrop)).toBe(BG_FIXED_ON);
    const p = deck(['s1', [locked]]);
    expect(lockGuard(p, patch(p, 's1', 'o', moved))).toBe(OBJECT_LOCK_ON ? LOCK_REFUSAL : undefined);
  });
});

describe('the lock writes (item 2 UI: the panel, the menus, Alt+Shift+L, the badge)', () => {
  const objects = [
    shape('bgRect', { origin: bg }),
    text('free'),
    shape('L', { lock: 'all' }),
    image('P', { lock: 'position' }),
    shape('openBg', { origin: bg, lock: 'none' }),
  ];
  const lockOf = (os: readonly SlideObject[], id: string) => os.find((o) => o.id === id)?.lock;

  it('lockToggleOf: Unlock when every selected object is locked (either kind), else Lock; none for nothing or off', () => {
    expect(lockToggleOf(objects, ['L', 'P'], ON)).toBe('unlock');
    expect(lockToggleOf(objects, ['bgRect'], ON)).toBe('unlock');
    expect(lockToggleOf(objects, ['free'], ON)).toBe('all');
    expect(lockToggleOf(objects, ['free', 'L'], ON)).toBe('all');
    expect(lockToggleOf(objects, ['openBg'], ON)).toBe('all');
    expect(lockToggleOf(objects, [], ON)).toBeUndefined();
    expect(lockToggleOf(objects, ['gone'], ON)).toBeUndefined();
    expect(lockToggleOf(objects, ['L'], OFF)).toBeUndefined();
  });

  it('withLock Lock / Lock position only: the unlocked members are locked, a locked one keeps its kind', () => {
    const a = withLock(objects, ['free', 'L', 'P', 'openBg'], 'position', ON);
    expect(['free', 'L', 'P', 'openBg'].map((id) => lockOf(a, id))).toEqual([
      'position',
      'all',
      'position',
      'position',
    ]);
    const b = withLock(objects, ['free'], 'all', ON);
    expect(lockOf(b, 'free')).toBe('all');
    // Nothing else changes, and the same array back when nothing would.
    expect(b.filter((o) => o.id !== 'free')).toEqual(objects.filter((o) => o.id !== 'free'));
    expect(withLock(objects, ['L', 'P'], 'all', ON)).toBe(objects);
  });

  it("withLock Unlock: an object loses the field, an imported background is stored 'none'", () => {
    const u = withLock(objects, ['L', 'P', 'bgRect', 'free'], 'unlock', ON);
    expect('lock' in u.find((o) => o.id === 'L')!).toBe(false);
    expect('lock' in u.find((o) => o.id === 'P')!).toBe(false);
    expect(lockOf(u, 'bgRect')).toBe('none');
    expect(userLockOf(u.find((o) => o.id === 'bgRect')!, ON)).toBeUndefined();
    expect(u.find((o) => o.id === 'free')).toBe(objects[1]);
  });

  it('a lock write alone passes the guard, and is undone by its opposite', () => {
    const p = deck(['s1', objects]);
    const locked = edit(p, 's1', (os) => [...withLock(os, ['free'], 'all', ON)]);
    expect(lockGuard(p, locked, undefined, ON)).toBeUndefined();
    const unlocked = edit(locked, 's1', (os) => [
      ...withLock(os, ['free', 'L', 'P', 'bgRect'], 'unlock', ON),
    ]);
    expect(lockGuard(locked, unlocked, undefined, ON)).toBeUndefined();
  });

  it('off: withLock writes nothing', () => {
    for (const act of ['all', 'position', 'unlock'] as const)
      expect(withLock(objects, ['free', 'L', 'bgRect'], act, OFF)).toBe(objects);
  });

  it('lockedBackgroundIds: the locked role bg objects, bottom first; none off', () => {
    const two = [shape('w', { origin: bg }), image('pic', { origin: bg }), text('t'), ...objects.slice(4)];
    expect(lockedBackgroundIds(two, ON)).toEqual(['w', 'pic']);
    expect(lockedBackgroundIds(objects, ON)).toEqual(['bgRect']);
    expect(lockedBackgroundIds(objects, OFF)).toEqual([]);
  });

  it('lockBadges: one per locked object at its top-left corner as drawn, one for the backgrounds; none off', () => {
    const turned = shape('T', { lock: 'all', box: box(100, 100, 200, 100, 90) });
    const os = [shape('w', { origin: bg }), image('pic', { origin: bg }), ...objects.slice(1), turned];
    // BG_FIXED_ON off: the locked backgrounds are hit targets and share one badge (a fixed one has none, below).
    const badges = lockBadges(os, { objectLock: true, bgFixed: false });
    expect(badges.map((b) => [b.id, b.lock, b.background])).toEqual([
      ['w', 'all', true],
      ['L', 'all', false],
      ['P', 'position', false],
      ['T', 'all', false],
    ]);
    expect(badges[1]).toMatchObject({ x: 100, y: 100 });
    // Turned a quarter about its centre (200, 150): the top-left corner is at (250, 50).
    expect(badges[3]!.x).toBeCloseTo(250);
    expect(badges[3]!.y).toBeCloseTo(50);
    expect(lockBadges(os, OFF)).toEqual([]);
  });

  it('lockBadges: a fixed background has no badge, so nothing covers its top-left corner; BG_FIXED_ON off it has', () => {
    // CI e2e (step 8): the "Unlock background" badge's button sat on the slide's top-left corner over the fixed
    // background, took the press of a box select started there (editor-group, editor-lock, ipad/group) and its dark
    // square covered the Pro7 backdrop's corner (pro7-import). A fixed background is not a hit target (item 1): a
    // press on it, its corner included, is a press on empty space; it is unlocked through "Unlock background" in the
    // empty-canvas menu and the Background section.
    const os = [shape('w', { origin: bg }), image('pic', { origin: bg }), ...objects.slice(1)];
    expect(lockBadges(os, ON).filter((b) => b.background)).toEqual([]);
    expect(lockBadges(os, ON).map((b) => b.id)).toEqual(['L', 'P']);
    // Lock position only on a background: not fixed (it is selectable), so it keeps its badge.
    const pos = [shape('w', { origin: bg, lock: 'position' }), ...objects.slice(1)];
    expect(lockBadges(pos, ON).map((b) => [b.id, b.lock, b.background])).toEqual([
      ['w', 'position', true],
      ['L', 'all', false],
      ['P', 'position', false],
    ]);
    // BG_FIXED_ON off: the background is a hit target, and its badge is shown.
    expect(lockBadges(os, { objectLock: true, bgFixed: false }).map((b) => [b.id, b.background])).toEqual([
      ['w', true],
      ['L', false],
      ['P', false],
    ]);
  });
});
