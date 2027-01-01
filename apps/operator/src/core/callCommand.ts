import {
  type ItemBand,
  type LiveCommand,
  type LiveEvent,
  type LivePassage,
  newId,
  type TimerSpec,
} from '@ordo/domain';
import type { CallName, StageTimerCall } from './protocol.ts';

/**
 * The live command of a call from the page, for the calls that are one command and nothing else; undefined: it is not one of
 * them, or asks for nothing. `at`: the time of a GO pressed now, `hubNow`: the hub's time.
 */
export function callCommand(
  name: CallName,
  args: readonly unknown[],
  at: () => number,
  hubNow: number,
): LiveCommand | undefined {
  const n = (i: number) => Number(args[i]);
  switch (name) {
    case 'go':
      return { k: 'go', cueIndex: n(0), at: at() };
    case 'select':
      return { k: 'select', cueIndex: n(0) };
    case 'showPassage': {
      const p = args[0] as Pick<LivePassage, 'id' | 'title' | 'slides' | 'index'>;
      return { k: 'passage.show', id: p.id, title: p.title, slides: p.slides, index: p.index, at: at() };
    }
    case 'passagePart':
      return { k: 'passage.part', index: n(0), at: at() };
    case 'goToSection':
      return { k: 'goToSection', sectionIndex: n(0), at: at() };
    case 'sendMessage': {
      const t = String(args[0] ?? '').trim();
      if (!t) return undefined;
      const ttl = Number(args[1]) || undefined;
      return { k: 'message.send', id: newId(), text: t.slice(0, 500), ttlMs: ttl, at: hubNow };
    }
    case 'dismissMessage':
      return { k: 'message.dismiss', id: String(args[0]) };
    case 'lowerThird':
      return { k: 'lowerThird', text: String(args[0] ?? ''), at: at() };
    case 'timerStart':
      return {
        k: 'timer.start',
        timerId: String(args[0]),
        spec: args[1] as TimerSpec | undefined,
        at: hubNow,
      };
    case 'timerStop':
      return { k: 'timer.stop', timerId: String(args[0]), at: hubNow };
    case 'timerReset':
      return { k: 'timer.reset', timerId: String(args[0]), at: hubNow };
    case 'stageTimer': {
      const what = args[0] as StageTimerCall;
      if (what.k === 'stageTimer.start' || what.k === 'stageTimer.warn') return { ...what, at: hubNow };
      return { k: what.k, at: hubNow };
    }
    case 'media': {
      const k = args[0] as 'media.play' | 'media.pause' | 'media.restart';
      if (k === 'media.play' || k === 'media.pause' || k === 'media.restart') return { k, at: at() };
      return undefined;
    }
    case 'music':
      return { k: args[0] === 'next' ? 'music.next' : 'music.play', at: at() };
    case 'runTrigger':
      return { k: 'trigger.run', itemId: String(args[0]), at: at() };
    case 'stepLights': {
      const by = Number(args[0]);
      return { k: 'lights.step', by: by > 0 ? 1 : by < 0 ? -1 : 0, at: at() };
    }
    case 'showLooks':
      return args[0] as Extract<LiveEvent, { k: 'looks.show' }>;
    case 'skipItem':
      return { k: 'item.skip', itemId: String(args[0]), skipped: Boolean(args[1]) };
    case 'arrangeItem':
      return {
        k: 'item.arrange',
        itemId: String(args[0]),
        sections: args[1] === null ? null : (args[1] as string[]),
      };
    case 'bandItem':
      return { k: 'item.band', itemId: String(args[0]), band: (args[1] as ItemBand) ?? null };
    case 'rehearse':
      return { k: 'rehearse', on: args[0] === true, at: at() };
    case 'rehearseAudience':
      return { k: 'rehearse.audience', on: args[0] === true, at: at() };
    case 'hideItemSlides':
      return { k: 'item.hideSlides', itemId: String(args[0]), hiddenSlides: args[1] as string[] };
    case 'editSlideText':
      return {
        k: 'slide.editText',
        presentationId: String(args[0]),
        slideId: String(args[1]),
        objectId: String(args[2]),
        text: String(args[3] ?? ''),
      };
    default:
      return undefined;
  }
}
