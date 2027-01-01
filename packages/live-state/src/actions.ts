import {
  type ActionId,
  type KeyMap,
  type LiveEvent,
  type LiveState,
  MANUAL_ELAPSED_TIMER_ID,
  sectionsOfItem,
  STAGE_TIMER_ID,
  usableHotKey,
} from '@ordo/domain';
import { goIsStep } from './cues.ts';

export type ActionContext = {
  messagePresets?: string[];
  newId?: () => string;
};

/**
 * Map a surface action to a live event. Returns null for actions that are not live events
 * (audio, launch, relaunch) or that have no effect in the current state. `clearAll` confirmation is the
 * caller's job. Section indices are 0-based; slide numbers (goToSlide) are 1-based within the live section
 * and count hidden slides, which a slide key shows (design/27 §9).
 */
export function actionToEvent(
  s: LiveState,
  action: { id: ActionId; arg?: number | string },
  at: number,
  ctx: ActionContext = {},
): Exclude<LiveEvent, { k: 'prerender.add' }> | null {
  switch (action.id) {
    case 'go':
      // The live slide's next click first (design/36), unless the operator picked another cue.
      if (goIsStep(s)) return { k: 'next', at };
      if (s.armed !== undefined) return { k: 'go', cueIndex: s.armed, at };
      return { k: 'next', at };
    case 'next':
      return { k: 'next', at };
    case 'prev':
      return { k: 'prev', at };
    case 'firstSlide': {
      const ref = s.live ?? s.armed;
      if (ref === undefined) return null;
      const cur = s.cues[ref];
      if (!cur) return null;
      const itemCues = s.cues.filter((c) => c.itemIndex === cur.itemIndex && !c.hidden);
      const first = itemCues[0];
      return first ? { k: 'go', cueIndex: first.index, at } : null;
    }
    case 'lastSlide': {
      const ref = s.live ?? s.armed;
      if (ref === undefined) return null;
      const cur = s.cues[ref];
      if (!cur) return null;
      const itemCues = s.cues.filter((c) => c.itemIndex === cur.itemIndex && !c.hidden);
      const last = itemCues[itemCues.length - 1];
      return last ? { k: 'go', cueIndex: last.index, at } : null;
    }
    case 'nextItem':
      return { k: 'nextItem', at };
    case 'prevItem':
      return { k: 'prevItem', at };
    case 'skipNextItem': {
      if (s.mode !== 'live' || !s.resolved) return null;
      const curItem = s.live !== undefined ? s.cues[s.live]?.itemIndex : -1;
      const items = s.resolved.playlist.items;
      for (let i = (curItem ?? -1) + 1; i < items.length; i++) {
        const it = items[i]!;
        // 0.16.0 SO-1: a header is never skipped (it has no cue to skip).
        if (it.kind === 'header') continue;
        if (!it.skipped) return { k: 'item.skip', itemId: it.id, skipped: true };
      }
      return null;
    }
    case 'goToItem': {
      const n = Number(action.arg ?? 1);
      // 0.16.0 SO-1: n counts the items that are not headers (identical when there are none).
      const itemCues = s.cues.filter((c) => c.itemIndex === storedItemIndex(s, n - 1) && !c.hidden);
      const target = itemCues[0];
      return target ? { k: 'go', cueIndex: target.index, at } : null;
    }
    case 'goToSection': {
      const idx = Number(action.arg ?? 0);
      return Number.isFinite(idx) ? { k: 'goToSection', sectionIndex: idx, at } : null;
    }
    case 'goToSlide': {
      const n = Number(action.arg ?? 1);
      const ref = s.live ?? s.armed;
      if (ref === undefined) return null;
      const cur = s.cues[ref];
      if (!cur) return null;
      const sameSection = s.cues.filter(
        (c) => c.itemIndex === cur.itemIndex && c.arrangementPos === cur.arrangementPos,
      );
      const target = sameSection[n - 1];
      if (!target) {
        // Not a slide presentation: fall back to the Nth section.
        const sec = sectionsOfItem(s.cues, ref)[n - 1];
        return sec ? { k: 'go', cueIndex: sec.entry, at } : null;
      }
      return { k: 'go', cueIndex: target.index, at };
    }
    case 'goToSlideItem': {
      const n = Number(action.arg ?? 1);
      const ref = s.live ?? s.armed;
      if (ref === undefined) return null;
      const cur = s.cues[ref];
      if (!cur) return null;
      const itemCues = s.cues.filter((c) => c.itemIndex === cur.itemIndex);
      const target = itemCues[n - 1];
      return target ? { k: 'go', cueIndex: target.index, at } : null;
    }
    case 'clearSlide':
      if (s.passage) return s.blankText ? { k: 'passage.end', at } : { k: 'clear', layer: 'slide', at };
      if (s.blankText) return { k: 'blankText', on: false, at };
      if (!s.layers.slide.content && !s.black && s.live !== undefined && s.cues[s.live]?.kind === 'slide') {
        return { k: 'blankText', on: true, at };
      }
      return { k: 'clear', layer: 'slide', at };
    case 'toggleBlankText':
      return { k: 'blankText', at };
    case 'toggleBlack':
      return { k: 'blackout', on: !s.blackout, at };
    // Putting one up is the page's: it is looked up first.
    case 'biblePassage':
      return s.passage ? { k: 'passage.end', at } : null;
    case 'clearAll':
      return { k: 'clear', layer: 'all', at };
    case 'clearLowerThird':
      return { k: 'clear', layer: 'lowerThird', at };
    case 'clearProps':
      return { k: 'clear', layer: 'props', at };
    case 'clearMedia':
      return { k: 'clear', layer: 'media', at };
    case 'clearBackground':
      return { k: 'clear', layer: 'background', at };
    case 'logo':
      return { k: 'logo', at };
    case 'mediaPlayPause':
      return { k: 'media.play', at };
    case 'mediaRestart':
      return { k: 'media.restart', at };
    case 'timerStart': {
      const id = String(action.arg ?? MANUAL_ELAPSED_TIMER_ID);
      // Its length is typed in the Timers tab; a key starts what is there, or goes on after a stop.
      if (id === STAGE_TIMER_ID) return s.stageTimer ? { k: 'stageTimer.resume', at } : null;
      return {
        k: 'timer.start',
        timerId: id,
        spec: s.timers[id]?.spec ?? { kind: 'elapsed', label: 'Elapsed' },
        at,
      };
    }
    case 'timerStop':
      if (action.arg === STAGE_TIMER_ID) return { k: 'stageTimer.stop', at };
      return { k: 'timer.stop', timerId: String(action.arg ?? MANUAL_ELAPSED_TIMER_ID), at };
    case 'timerReset':
      if (action.arg === STAGE_TIMER_ID) return { k: 'stageTimer.reset', at };
      return { k: 'timer.reset', timerId: String(action.arg ?? MANUAL_ELAPSED_TIMER_ID), at };
    case 'messagePreset': {
      const text = ctx.messagePresets?.[Number(action.arg ?? 0)];
      if (!text || !ctx.newId) return null;
      return { k: 'message.send', id: ctx.newId(), text, at };
    }
    case 'messageDismiss': {
      const m = s.messages[0];
      return m ? { k: 'message.dismiss', id: m.id } : null;
    }
    default:
      return null;
  }
}

/**
 * The stored index of the k-th (0-based) playlist item that is not a header (0.16.0 SO-1); k itself when the
 * playlist has no header or is unknown, so `goToItem` keeps 0.15.0's meaning there.
 */
function storedItemIndex(s: LiveState, k: number): number {
  const items = s.resolved?.playlist.items;
  if (!items?.some((it) => it.kind === 'header')) return k;
  let seen = -1;
  for (let i = 0; i < items.length; i++) {
    if (items[i]!.kind === 'header') continue;
    seen++;
    if (seen === k) return i;
  }
  return -1;
}

/**
 * 0.16.0 SO-3 (`HOTKEYS_ON`, read by the caller): the action a ProPresenter hot key does during a service, after
 * the operator keymap (which always wins) and the reserved/editor keys (`usableHotKey`): a slide hot key of the
 * live (else armed) item goes to that slide (`goToSlideItem`, its first cue in the item), a section hot key to
 * that section (`goToSection`). Null: the key means nothing here.
 */
export function hotKeyAction(
  s: LiveState,
  combo: string,
  keymap: KeyMap,
): { id: 'goToSlideItem' | 'goToSection'; arg: number } | null {
  if (!usableHotKey(combo, keymap)) return null;
  const ref = s.live ?? s.armed;
  if (ref === undefined) return null;
  const cur = s.cues[ref];
  if (!cur) return null;
  const itemCues = s.cues.filter((c) => c.itemIndex === cur.itemIndex);
  const k = itemCues.findIndex((c) => c.hotKey === combo);
  if (k >= 0) return { id: 'goToSlideItem', arg: k + 1 };
  const secs = sectionsOfItem(s.cues, ref);
  const j = secs.findIndex((x) => s.cues[x.first]?.sectionHotKey === combo);
  return j >= 0 ? { id: 'goToSection', arg: j } : null;
}
