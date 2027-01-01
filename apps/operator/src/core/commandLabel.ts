import type { LiveCommand } from '@ordo/domain';
import { ACTION_LABELS as A } from '../lib/actionLabels.ts';

const LABELS: Record<Exclude<LiveCommand['k'], 'clear'>, string> = {
  goLive: 'Go live',
  endService: 'End service',
  select: 'Arm slide',
  go: 'Show slide',
  next: A.next,
  prev: A.prev,
  nextItem: A.nextItem,
  prevItem: A.prevItem,
  goToSection: A.goToSection,
  blankText: A.toggleBlankText,
  blackout: A.toggleBlack,
  'passage.show': 'Show Bible passage',
  'passage.part': 'Show another part of the passage',
  'passage.end': 'Take the Bible passage off',
  logo: A.logo,
  lowerThird: 'Show banner',
  'media.play': 'Play media',
  'media.pause': 'Pause media',
  'media.restart': A.mediaRestart,
  'media.ended': 'End media',
  'audio.stop': A.audioFadeOut,
  'audio.ended': 'End audio',
  'music.next': 'Next song',
  'music.play': 'Play music',
  'trigger.run': 'Run trigger',
  'lights.step': 'Move the lights',
  'timer.start': A.timerStart,
  'timer.stop': A.timerStop,
  'timer.reset': A.timerReset,
  'stageTimer.start': 'Start stage timer',
  'stageTimer.stop': 'Stop stage timer',
  'stageTimer.resume': 'Resume stage timer',
  'stageTimer.reset': 'Reset stage timer',
  'stageTimer.warn': 'Change stage timer',
  'stageTimer.clear': 'Take stage timer off',
  'message.send': 'Send stage message',
  'message.dismiss': A.messageDismiss,
  'message.clear': 'Clear stage messages',
  'prerender.use': 'Use image for slide',
  'item.skip': 'Skip item',
  'item.arrange': 'Change arrangement',
  'item.band': 'Change key or note for the band',
  rehearse: 'Rehearse',
  'rehearse.audience': 'Show the audience the rehearsal',
  'item.hideSlides': 'Hide slides',
  'slide.editText': 'Edit slide text',
  'looks.show': 'Show looks as they are now',
};

const CLEAR: Record<Extract<LiveCommand, { k: 'clear' }>['layer'], string> = {
  slide: A.clearSlide,
  lowerThird: A.clearLowerThird,
  props: A.clearProps,
  media: A.clearMedia,
  background: A.clearBackground,
  audio: A.audioFadeOut,
  all: A.clearAll,
};

/** What a live command is called on the page, for the messages about one that was not done. */
export function commandLabel(c: LiveCommand): string {
  return c.k === 'clear' ? CLEAR[c.layer] : LABELS[c.k];
}
