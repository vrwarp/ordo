import type { ActionId } from '@ordo/domain';

export type Action = { id: ActionId; arg?: number | string };
export type Dispatch = (a: Action, source: 'keyboard' | 'streamdeck' | 'midi' | 'ui') => void;

/** Actions that go to a number: a MIDI message can give it (`MidiMapping.paramSource`). */
export const NUMBERED_ACTIONS: ReadonlySet<ActionId> = new Set<ActionId>([
  'goToSection',
  'goToSlide',
  'goToItem',
  'goToSlideItem',
  'messagePreset',
]);

/** Those whose stored number counts from 0 (`actionToEvent`); the others', and every number people see, count from 1. */
export const COUNTS_FROM_ZERO: ReadonlySet<ActionId> = new Set<ActionId>(['goToSection', 'messagePreset']);
