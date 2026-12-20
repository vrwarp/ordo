import type { SlideObject } from '@ordo/domain';
import { formatSelection } from './actions.ts';
import { change, useEditor } from './editorStore.ts';
import { validLang, valuePatch } from './FormatBar.tsx';
import { lockedWrite } from './lockedWrite.ts';
import { updateObject } from './ops.ts';

/*
 * ed1 EO-7 (`EDITOR_FIXES_ON`): per-selection letter spacing and language, reachable again from the panel (0.15.0's
 * FormatBarView, their only UI, is rendered nowhere). With characters selected the selected run is written
 * (`formatSelection`), else the box's style. Each write goes through the live lock.
 */

type TextObject = Extract<SlideObject, { type: 'text' }>;
type Range = { start: number; end: number };

const hasRange = (r: Range | undefined, o: TextObject): r is Range =>
  !!r && r.end > r.start && r.start >= 0 && r.end <= o.text.length;

function writeStyle(o: TextObject, fn: (st: TextObject['style']) => TextObject['style'], key: string): void {
  const slideId = useEditor.getState().slideId;
  if (!slideId) return;
  lockedWrite(() =>
    change(
      (p) =>
        updateObject(p, slideId, o.id, (x) =>
          x.type === 'text' ? ({ ...x, style: fn(x.style) } as SlideObject) : x,
        ),
      key,
    ),
  );
}

/**
 * Letter spacing (px) of the selection, or of the box without one. `key` (the slider's gesture key during a drag,
 * its field key otherwise) coalesces the writes into one undo step; on a selection it is kept to that range, so
 * the same field changed on another selection is a step of its own.
 */
export function writeLetterSpacing(o: TextObject, range: Range | undefined, px: number, key?: string): void {
  if (hasRange(range, o)) {
    const k = key === undefined ? undefined : `${key}:${range.start}-${range.end}`;
    lockedWrite(() => formatSelection(o.id, range.start, range.end, valuePatch.letterSpacing(o, px), k));
    return;
  }
  writeStyle(o, (st) => ({ ...st, letterSpacing: px }), key ?? `style:${o.id}:letterSpacing`);
}

/** The language (BCP 47) of the selection, or of the box without one; '' clears the box's. Invalid: nothing. */
export function writeLang(o: TextObject, range: Range | undefined, tag: string): void {
  const t = tag.trim();
  if (t && !validLang(t)) return;
  if (hasRange(range, o)) {
    if (!t) return;
    lockedWrite(() => formatSelection(o.id, range.start, range.end, valuePatch.lang(o, t)));
    return;
  }
  writeStyle(
    o,
    (st) => {
      if (t) return { ...st, lang: t };
      const { lang: _, ...rest } = st;
      return rest as TextObject['style'];
    },
    `style:${o.id}:lang`,
  );
}
