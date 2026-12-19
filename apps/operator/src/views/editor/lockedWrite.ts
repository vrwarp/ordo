import { INSERT_SURFACE_ON } from './editorTools.ts';
import { type PreviewOverride, useEditor } from './editorStore.ts';

/*
 * Track I (design-editor-tools §4.5): every write of the editor tools reads the live lock when it runs. `change()`
 * does not check the lock, and the panel's and the bar's setters capture it at render; a slider throttled to a
 * frame, a handle drag, or a gallery or palette callback can run after the lock engaged. So they all go through
 * `lockedWrite`, and what is pending is cancelled when the lock engages (`onLockEngage`): throttles drop their
 * trailing write, drags end without writing, the hover preview is cleared and galleries close.
 */

const engageListeners = new Set<() => void>();

/** Set by the editor from its lock source (EditorView: the presentation is in the live playlist). */
export function setLiveLocked(on: boolean): void {
  const s = useEditor.getState();
  if (s.liveLocked === on) return;
  useEditor.setState(
    on
      ? { liveLocked: true, ...(s.previewOverride ? { previewOverride: undefined } : {}) }
      : { liveLocked: false },
  );
  if (on) for (const l of [...engageListeners]) l();
}

/** Run `fn` unless the live lock is on now; whether it ran. */
export function lockedWrite(fn: () => void): boolean {
  if (useEditor.getState().liveLocked) return false;
  fn();
  return true;
}

/** Called each time the lock engages (cancel pending writes, end drags, close galleries); returns its removal. */
export function onLockEngage(fn: () => void): () => void {
  engageListeners.add(fn);
  return () => {
    engageListeners.delete(fn);
  };
}

/** Show `p` on the canvas without changing the draft (a desktop hover); undefined clears it. */
export function setPreviewOverride(p: PreviewOverride | undefined, on: boolean = INSERT_SURFACE_ON): void {
  const s = useEditor.getState();
  if (!p) {
    if (s.previewOverride) useEditor.setState({ previewOverride: undefined });
    return;
  }
  if (!on || s.liveLocked) return;
  // A preview is of the selected object on the open slide (the panel's or the bar's). A hover timer that fires
  // after the selection or the slide moved on would otherwise leave a preview nothing clears (deepen IW).
  if (p.slideId !== s.slideId || !(s.objectId === p.id || s.objectIds?.includes(p.id))) return;
  useEditor.setState({ previewOverride: p });
}

type Schedule = (fn: () => void) => () => void;

const frameSchedule: Schedule = (fn) => {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(() => fn());
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(fn, 16);
  return () => clearTimeout(id);
};

/** A schedule of one call per `ms` (picture soft edge and inner shadow: one update per 100 ms, §3). */
export function everyMs(ms: number): Schedule {
  return (fn) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  };
}

export interface FrameWriter<T> {
  /** The latest value of a drag: written at the next frame (one write per frame). */
  push(v: T): void;
  /** Write the pending value now (the pointer released). */
  flush(): void;
  /** Drop the pending value (a slide change, an unmount). */
  cancel(): void;
  /** Cancel and stop listening for the lock. */
  dispose(): void;
}

/**
 * A slider's or a handle drag's writer: values pushed during a frame coalesce into one write (`write` passes a
 * stable undo key, so the drag is one undo step and one journal write). Each write goes through `lockedWrite`;
 * the lock engaging cancels what is pending.
 */
export function createFrameWriter<T>(
  write: (v: T) => void,
  opts: {
    schedule?: Schedule;
    /** Review editor-8: a pending value was dropped (the lock engaged, or it was on when the frame came). */
    onDrop?: () => void;
  } = {},
): FrameWriter<T> {
  const schedule = opts.schedule ?? frameSchedule;
  let pending: { v: T } | undefined;
  let cancelTimer: (() => void) | undefined;
  const run = () => {
    cancelTimer = undefined;
    const p = pending;
    pending = undefined;
    if (p && !lockedWrite(() => write(p.v))) opts.onDrop?.();
  };
  const cancel = () => {
    cancelTimer?.();
    cancelTimer = undefined;
    pending = undefined;
  };
  const drop = () => {
    const had = pending !== undefined;
    cancel();
    if (had) opts.onDrop?.();
  };
  const off = onLockEngage(drop);
  return {
    push(v) {
      if (useEditor.getState().liveLocked) return;
      pending = { v };
      if (!cancelTimer) cancelTimer = schedule(run);
    },
    flush() {
      cancelTimer?.();
      run();
    },
    cancel,
    dispose() {
      cancel();
      off();
    },
  };
}
