/**
 * Track I (design-editor-tools §4.3, §4.5): the live lock read at call time (`lockedWrite`, `liveLocked` in the
 * editor store) and the hover preview seam (`previewOverride`). A slider drag or a handle drag goes through a
 * frame writer that coalesces to one write per frame under one undo key; the lock engaging mid-drag cancels
 * what is pending and drops every later write, so the draft and the history stay as they were. A preview
 * never touches the draft, the history, the dirty flag, the journal or the slide's picture key, is cleared by
 * a slide or selection change, an edit, the lock, and does nothing with track I off. Red first.
 */
import { Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { drawnPart } from '@ordo/domain/prerender.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canvasContent } from '../src/views/editor/canvasContent.ts';
import {
  change,
  getParkedSessionIds,
  openPresentation,
  selectObject,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import {
  createFrameWriter,
  lockedWrite,
  onLockEngage,
  setLiveLocked,
  setPreviewOverride,
} from '../src/views/editor/lockedWrite.ts';
import { getSlide, updateObject } from '../src/views/editor/ops.ts';

const rect = (id: string, x: number): SlideObject =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box: { x, y: 100, w: 300, h: 200, rotation: 0 },
    fill: { r: 40, g: 90, b: 200, a: 1 },
    opacity: 1,
    radius: 0,
  }) as SlideObject;

const deck = Presentation.parse({
  id: 'lockdeck',
  title: 'Deck',
  kind: 'slides',
  sections: [
    {
      id: 'sec',
      label: 'Main',
      short: 'M',
      slides: [
        SlideSchema.parse({ id: 's1', objects: [rect('a', 100), rect('b', 600)] }),
        SlideSchema.parse({ id: 's2', objects: [] }),
      ],
    },
  ],
});

const moveA = (x: number) => () =>
  change((p) => updateObject(p, 's1', 'a', (o) => ({ ...o, box: { ...o.box, x } })), 'shape:a:x');

/** A frame scheduler the test steps by hand. */
function manualFrames() {
  const queue: (() => void)[] = [];
  return {
    schedule(fn: () => void) {
      queue.push(fn);
      return () => {
        const i = queue.indexOf(fn);
        if (i >= 0) queue.splice(i, 1);
      };
    },
    step() {
      for (const fn of queue.splice(0)) fn();
    },
    get pending() {
      return queue.length;
    },
  };
}

beforeEach(() => {
  setLiveLocked(false);
  openPresentation(deck);
  selectSlide('s1');
});
afterEach(() => setLiveLocked(false));

describe('lockedWrite: the lock read when the write runs', () => {
  it('runs while unlocked, drops while locked', () => {
    expect(lockedWrite(moveA(150))).toBe(true);
    expect(getSlide(useEditor.getState().draft!, 's1')!.objects[0]!.box.x).toBe(150);
    setLiveLocked(true);
    const before = useEditor.getState().draft;
    expect(lockedWrite(moveA(170))).toBe(false);
    expect(useEditor.getState().draft).toBe(before);
  });
  it('the store says whether it is locked now', () => {
    expect(useEditor.getState().liveLocked).toBe(false);
    setLiveLocked(true);
    expect(useEditor.getState().liveLocked).toBe(true);
  });
  it('lock engage listeners run once per engage', () => {
    let n = 0;
    const off = onLockEngage(() => n++);
    setLiveLocked(true);
    setLiveLocked(true);
    setLiveLocked(false);
    setLiveLocked(true);
    off();
    setLiveLocked(false);
    setLiveLocked(true);
    expect(n).toBe(2);
  });
});

describe('frame writer: a slider drag', () => {
  it('coalesces a drag into one write per frame and one undo step', () => {
    const f = manualFrames();
    const w = createFrameWriter<number>((x) => moveA(x)(), { schedule: f.schedule });
    w.push(110);
    w.push(120);
    w.push(130);
    expect(f.pending).toBe(1);
    f.step();
    w.push(140);
    f.step();
    w.flush();
    expect(getSlide(useEditor.getState().draft!, 's1')!.objects[0]!.box.x).toBe(140);
    undo();
    expect(getSlide(useEditor.getState().draft!, 's1')!.objects[0]!.box.x).toBe(100);
    expect(useEditor.getState().canUndo).toBe(false);
  });
  it('the lock engaging mid-slider leaves the draft and the history unchanged', () => {
    const f = manualFrames();
    const w = createFrameWriter<number>((x) => moveA(x)(), { schedule: f.schedule });
    const draft = useEditor.getState().draft;
    w.push(300);
    setLiveLocked(true);
    f.step();
    w.push(400);
    f.step();
    w.flush();
    expect(useEditor.getState().draft).toBe(draft);
    expect(useEditor.getState().canUndo).toBe(false);
    expect(useEditor.getState().dirty).toBe(false);
    w.dispose();
  });
  it('the lock engaging mid-handle-drag after some writes keeps only the writes before it', () => {
    const f = manualFrames();
    const w = createFrameWriter<number>((x) => moveA(x)(), { schedule: f.schedule });
    w.push(200);
    f.step();
    w.push(250);
    setLiveLocked(true);
    f.step();
    w.flush();
    expect(getSlide(useEditor.getState().draft!, 's1')!.objects[0]!.box.x).toBe(200);
    w.dispose();
  });
  it('cancel drops the trailing write (a slide change or an unmount)', () => {
    const f = manualFrames();
    const w = createFrameWriter<number>((x) => moveA(x)(), { schedule: f.schedule });
    w.push(500);
    w.cancel();
    f.step();
    w.flush();
    expect(useEditor.getState().dirty).toBe(false);
    w.dispose();
  });
});

describe('previewOverride: the hover preview seam', () => {
  const big = rect('a', 900);
  const snapshot = () => {
    const s = useEditor.getState();
    return {
      draft: s.draft,
      dirty: s.dirty,
      canUndo: s.canUndo,
      canRedo: s.canRedo,
      parked: getParkedSessionIds().join(','),
      key: JSON.stringify(drawnPart(getSlide(s.draft!, 's1')!)),
    };
  };
  // A preview is of the selected object (the panel's or the bar's): select it first.
  beforeEach(() => selectObject('a'));
  it('the canvas draws the preview; nothing stored changes', () => {
    const before = snapshot();
    setPreviewOverride({ slideId: 's1', id: 'a', object: big }, true);
    expect(useEditor.getState().previewOverride?.object).toBe(big);
    const slide = getSlide(useEditor.getState().draft!, 's1')!;
    const drawn = canvasContent(slide, () => undefined, useEditor.getState().previewOverride);
    expect(drawn.objects.find((o) => o.id === 'a')!.box.x).toBe(900);
    expect(canvasContent(slide, () => undefined).objects.find((o) => o.id === 'a')!.box.x).toBe(100);
    expect(snapshot()).toEqual(before);
  });
  it('applies only to its slide and an object that is there', () => {
    const s2 = getSlide(useEditor.getState().draft!, 's2')!;
    const other = canvasContent(s2, () => undefined, { slideId: 's1', id: 'a', object: big });
    expect(other.objects).toEqual([]);
    const s1 = getSlide(useEditor.getState().draft!, 's1')!;
    const gone = canvasContent(s1, () => undefined, { slideId: 's1', id: 'zz', object: big });
    expect(gone.objects.map((o) => o.id)).toEqual(['a', 'b']);
  });
  it('is cleared by a slide change, a selection change, an edit, undo and the lock', () => {
    const p = { slideId: 's1', id: 'a', object: big };
    for (const clear of [
      () => selectSlide('s2'),
      () => selectObject('b'),
      moveA(120),
      () => undo(),
      () => setLiveLocked(true),
    ]) {
      setLiveLocked(false);
      selectSlide('s1');
      selectObject('a');
      setPreviewOverride(p, true);
      expect(useEditor.getState().previewOverride).toBeDefined();
      clear();
      expect(useEditor.getState().previewOverride).toBeUndefined();
    }
  });
  it('is refused for an object that is not selected (a hover timer firing after the selection moved)', () => {
    selectObject('b');
    setPreviewOverride({ slideId: 's1', id: 'a', object: big }, true);
    expect(useEditor.getState().previewOverride).toBeUndefined();
    selectObject(undefined);
    setPreviewOverride({ slideId: 's1', id: 'a', object: big }, true);
    expect(useEditor.getState().previewOverride).toBeUndefined();
    selectObject('a');
    selectSlide('s2');
    setPreviewOverride({ slideId: 's1', id: 'a', object: big }, true);
    expect(useEditor.getState().previewOverride).toBeUndefined();
  });
  it('is refused while locked, and with track I off', () => {
    setPreviewOverride({ slideId: 's1', id: 'a', object: big }, false);
    expect(useEditor.getState().previewOverride).toBeUndefined();
    setLiveLocked(true);
    setPreviewOverride({ slideId: 's1', id: 'a', object: big }, true);
    expect(useEditor.getState().previewOverride).toBeUndefined();
  });
});
