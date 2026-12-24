import { useEffect, useMemo, useRef } from 'react';
import { gestureKey } from './history.ts';
import { createFrameWriter, everyMs } from './lockedWrite.ts';

/*
 * ed1 EO-1: the slider writer shared by the Effects Options sliders (Effects.tsx, 0.15.0's `createFxWriter`) and
 * the panel's slider fields (SliderNumberField: rotation, opacity, corner radius, stroke width, line spacing,
 * shadow distance and angle). Behaviour as 0.15.0's `createFxWriter`, moved here unchanged.
 */

/** Pointer drags of every Options slider, numbered: a drag's writes share one undo key (`gestureKey`). */
let gestures = 0;

/**
 * A slider's writer: one write per frame (or per 100 ms for pixel-heavy edits, `heavy`) plus one on release
 * (`flush`), each through `lockedWrite`; the lock engaging drops a pending value. A value pushed for one object is
 * never written to another: it carries the object's id and is dropped unless `currentId()` is still that id when it
 * is written. `write` gets the undo key: `undoKey` for keys pressed (they merge within 800 ms), and between `begin`
 * (pointer down) and `end` (pointer up, cancel or blur) the drag's own `gestureKey(undoKey, n)`, so a drag is one
 * undo step however long it rests and the next drag is its own (deepen E).
 */
export function createSliderWriter(
  currentId: () => string,
  write: (v: number, key: string | undefined) => void,
  opts: { heavy?: boolean; schedule?: (fn: () => void) => () => void; undoKey?: string } = {},
) {
  const w = createFrameWriter<{ id: string; v: number; key: string | undefined }>(
    (p) => {
      if (p.id === currentId()) write(p.v, p.key);
    },
    { schedule: opts.schedule ?? (opts.heavy ? everyMs(100) : undefined) },
  );
  let gesture: number | undefined;
  const keyNow = () =>
    opts.undoKey === undefined || gesture === undefined ? opts.undoKey : gestureKey(opts.undoKey, gesture);
  return {
    /** A pointer drag starts: its writes are one undo step. */
    begin: () => {
      gesture = ++gestures;
    },
    push: (v: number) => w.push({ id: currentId(), v, key: keyNow() }),
    flush: () => w.flush(),
    /** The drag ends: what is pending is written (under the drag's key), and later keys pressed merge as keys. */
    end: () => {
      w.flush();
      gesture = undefined;
    },
    cancel: () => w.cancel(),
    dispose: () => w.dispose(),
  };
}

/**
 * `createSliderWriter` for a control of the object `id`: the pending value is dropped when the object or the
 * slide changes, and the writer is disposed on unmount.
 */
export function useSliderWriter(
  id: string,
  slideId: string,
  undoKey: string | undefined,
  write: (v: number, key: string | undefined) => void,
  heavy = false,
) {
  const latest = useRef({ id, write });
  latest.current = { id, write };
  const w = useMemo(
    () =>
      createSliderWriter(
        () => latest.current.id,
        (v, k) => latest.current.write(v, k),
        { heavy, undoKey },
      ),
    [heavy, undoKey],
  );
  useEffect(() => () => w.dispose(), [w]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drop a pending value when the object or slide changes
  useEffect(() => () => w.cancel(), [id, slideId]);
  return w;
}
