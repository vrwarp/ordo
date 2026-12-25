/**
 * Follow-up 0.17.0 item 2 with main's slide layouts (owner decision 2026-12-25 "locks vs main's slide layouts"):
 * applying a layout to a slide (`relayoutSlide`, "Layout") and a layout edit that carries over to its slides
 * (`followLayouts`) APPLY and skip the user-locked objects, which stay exactly where and as they are (box, content and
 * their place in the stack among the others), as main skips `locked` placeholders. They are not refused whole by the
 * lock guard. A slide's plain backdrop is its background: it follows its layout's background as the Background
 * controls change it (the guard's 'background' exemption). Off (OBJECT_LOCK_ON false): main's results.
 */
import type { Presentation, ShapeObject, Slide, SlideObject, TextObject } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { useToasts } from '../src/state/toasts.ts';
import { change, openPresentation, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { getSlide, updateSlide } from '../src/views/editor/ops.ts';
import { DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';
import {
  followLayouts,
  layoutSlide,
  relayoutSlide,
  updateLayout,
  withLayouts,
} from '../src/views/editor/ops/layouts.ts';
import { lockGuard } from '../src/views/editor/ops/userLock.ts';

const ON = { objectLock: true };
const OFF = { objectLock: false };
const RED = { r: 200, g: 0, b: 0, a: 1 };

const ph = (s: Slide, name: string) =>
  s.objects.find((o): o is TextObject => o.type === 'text' && o.origin?.ph === name);
const at = (s: Slide, id: string) => s.objects.find((o) => o.id === id);
const asDeck = (slides: Slide[], meta: Partial<Presentation['meta']> = {}): Presentation =>
  ({
    id: 'p',
    rev: 1,
    kind: 'slides',
    title: 'Deck',
    meta: { tags: [], ...meta },
    sections: [{ id: 'sec', label: 'Main', short: 'M', slides }],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['sec'] }],
    archived: false,
  }) as unknown as Presentation;

/**
 * A "Title and points" slide whose title is Lock, whose body is Lock position only, with a Lock picture (a layout
 * picture box, role 'picture') under the title and a free note on top.
 */
function lockedSlide(): Slide {
  const s = layoutSlide('points', DEFAULT_LOOK, { title: 'Held title', body: 'one\ntwo' });
  const [back, title, body] = s.objects as [ShapeObject, TextObject, TextObject];
  const pic = {
    id: 'pic',
    type: 'shape',
    shape: 'rect',
    box: { x: 1500, y: 40, w: 300, h: 200, rotation: 0 },
    opacity: 1,
    radius: 0,
    fill: RED,
    origin: { src: 'ordo', role: 'picture' },
    lock: 'all',
  } as SlideObject;
  const note = {
    ...body,
    id: 'note',
    text: 'free',
    origin: undefined,
    box: { x: 10, y: 10, w: 100, h: 50, rotation: 0 },
  } as TextObject;
  return {
    ...s,
    id: 's1',
    objects: [back, pic, { ...title, id: 'T', lock: 'all' }, { ...body, id: 'B', lock: 'position' }, note],
  };
}

describe('relayoutSlide (a layout applied to a slide)', () => {
  it('ON: applies and skips the locked objects: box, content and place in the stack kept', () => {
    const s = lockedSlide();
    const out = relayoutSlide(s, 'columns', asDeck([s]), ON);
    expect(out.layout).toBe('columns');
    for (const id of ['pic', 'T', 'B']) expect(at(out, id)).toEqual(at(s, id));
    // The lock 'all' objects stay where they were in the stack among the objects kept.
    expect(lockGuard(asDeck([s]), asDeck([out]), 'background', ON)).toBeUndefined();
    // The layout's own boxes are there, empty (the locked words did not move into them).
    expect(out.objects.filter((o) => o.type === 'text' && o.origin?.ph === 'title')).toHaveLength(2);
    expect(out.objects.some((o) => o.id === 'note')).toBe(true);
  });
  it('ON: the unlocked words still move into the new layout', () => {
    const s = lockedSlide();
    const free = { ...s, objects: s.objects.map((o) => (o.id === 'B' ? { ...o, lock: undefined } : o)) };
    const out = relayoutSlide(free, 'quote', asDeck([free]), ON);
    expect(at(out, 'T')).toEqual(at(free, 'T'));
    const body = out.objects.find((o) => o.id === 'B') as TextObject;
    expect(body.text).toBe('one\ntwo');
    expect(body.box).not.toEqual((at(free, 'B') as TextObject).box);
  });
  it("OFF: main's result: the words go into the layout and a picture box goes", () => {
    const s = lockedSlide();
    const out = relayoutSlide(s, 'columns', asDeck([s]), OFF);
    expect(at(out, 'pic')).toBeUndefined();
    expect((at(out, 'B') as TextObject).box).not.toEqual((at(s, 'B') as TextObject).box);
    expect(lockGuard(asDeck([s]), asDeck([out]), 'background', ON)).toBeDefined();
  });
});

describe('followLayouts (a layout edit carried over to its slides)', () => {
  /** The deck with its own layouts, s1 locked and s2 a free copy, both of 'points'. */
  function decked(): Presentation {
    const s1 = lockedSlide();
    const s2: Slide = {
      ...s1,
      id: 's2',
      objects: s1.objects.map((o) => {
        const { lock: _l, ...rest } = o;
        return rest as SlideObject;
      }),
    };
    return withLayouts(asDeck([s1, s2]));
  }
  const edit = (p: Presentation) =>
    updateLayout(p, 'points', (l) => ({
      ...l,
      slide: {
        ...l.slide,
        objects: l.slide.objects.map((o, i) =>
          i === 0
            ? ({ ...o, fill: RED } as SlideObject)
            : o.type === 'text' && o.origin?.ph === 'title'
              ? { ...o, box: { ...o.box, x: 500 }, style: { ...o.style, fontSizePx: 40 } }
              : o.type === 'text' && o.origin?.ph === 'body'
                ? { ...o, box: { ...o.box, y: 400 }, style: { ...o.style, color: RED } }
                : o,
        ),
      },
    }));
  it('ON: the slides follow, the locked objects stay as they are; the backdrop follows the background', () => {
    const p = decked();
    const out = followLayouts(p, edit(p), ON);
    const [a, b] = out.sections[0]!.slides as [Slide, Slide];
    const [a0, b0] = p.sections[0]!.slides as [Slide, Slide];
    expect(at(a, 'T')).toEqual(at(a0, 'T'));
    expect(at(a, 'B')).toEqual(at(a0, 'B'));
    expect(ph(b, 'title')).toMatchObject({ box: { x: 500 }, style: { fontSizePx: 40 } });
    expect(ph(b, 'body')).toMatchObject({ box: { y: 400 }, style: { color: RED } });
    expect((a.objects[0] as ShapeObject).fill).toEqual(RED);
    expect((b.objects[0] as ShapeObject).fill).toEqual(RED);
    expect(lockGuard(p, out, 'background', ON)).toBeUndefined();
    expect(b0).not.toBe(b);
  });
  it("OFF: main's result: every slide follows, its `lock` unread", () => {
    const p = decked();
    const a = followLayouts(p, edit(p), OFF).sections[0]!.slides[0]!;
    expect(ph(a, 'title')).toMatchObject({ box: { x: 500 }, style: { fontSizePx: 40 } });
    expect(ph(a, 'body')).toMatchObject({ box: { y: 400 } });
  });
});

describe('change(): a layout and its slides are applied, not refused', () => {
  const st = () => useEditor.getState();
  const toasts = () => useToasts.getState().list.map((t) => t.text);
  beforeEach(() => {
    const s = lockedSlide();
    openPresentation(withLayouts(asDeck([s, { ...s, id: 's2' }])));
    selectSlide('s1');
    useToasts.setState({ list: [] });
  });
  it('a layout edit that carries to a slide with locked objects goes through', () => {
    const was = getSlide(st().draft!, 's1')!;
    change(
      (p) =>
        updateLayout(p, 'points', (l) => ({
          ...l,
          slide: {
            ...l.slide,
            objects: l.slide.objects.map((o, i) => (i === 0 ? ({ ...o, fill: RED } as SlideObject) : o)),
          },
        })),
      { tools: ON },
    );
    expect(toasts()).toEqual([]);
    const now = getSlide(st().draft!, 's1')!;
    expect((now.objects[0] as ShapeObject).fill).toEqual(RED);
    expect(at(now, 'T')).toEqual(at(was, 'T'));
    expect(st().canUndo).toBe(true);
  });
  it('a layout edit cannot carry an edit into a locked object even so', () => {
    const p = st().draft!;
    // A carry-over that would break a lock (not one followLayouts makes) is still refused.
    change(
      (q) => {
        const e = updateLayout(q, 'points', (l) => ({
          ...l,
          slide: { ...l.slide, objects: [...l.slide.objects] },
        }));
        return updateSlide(e, 's1', (s) => ({
          ...s,
          objects: s.objects.map((o) => (o.id === 'T' ? { ...o, box: { ...o.box, x: 9 } } : o)),
        }));
      },
      { tools: ON },
    );
    expect(st().draft).toBe(p);
    expect(toasts()).toHaveLength(1);
  });
  it('a layout applied to a slide with locked objects goes through, as "Layout" applies it', () => {
    const was = getSlide(st().draft!, 's1')!;
    change((q) => updateSlide(q, 's1', (s) => relayoutSlide(s, 'columns', q, ON)), {
      lockExempt: 'background',
      tools: ON,
    });
    expect(toasts()).toEqual([]);
    const now = getSlide(st().draft!, 's1')!;
    expect(now.layout).toBe('columns');
    for (const id of ['pic', 'T', 'B']) expect(at(now, id)).toEqual(at(was, id));
  });
});
