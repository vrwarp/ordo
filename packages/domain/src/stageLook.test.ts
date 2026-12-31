import { expect, it } from 'vitest';
import { DEFAULT_LOOKS, LOOK_MAIN, LOOK_STAGE } from './defaults.ts';
import type { LiveState } from './live.ts';
import { shownLook, shownLookId } from './stageLook.ts';

it('a stage screen shows the layout of the section, and no other screen does', () => {
  const words = { ...LOOK_STAGE, id: 'words', name: 'Words' };
  const looks = [...DEFAULT_LOOKS, words];
  const at = (stageLook?: string) => ({ stageLook }) as LiveState;
  const stage = { kind: 'stage' as const, lookId: LOOK_STAGE.id };
  const main = { kind: 'output' as const, lookId: LOOK_MAIN.id };
  const confidence = { kind: 'output' as const, lookId: LOOK_STAGE.id };
  expect(shownLookId(stage, at(), looks)).toBe(LOOK_STAGE.id);
  expect(shownLookId(stage, at('words'), looks)).toBe('words');
  expect(shownLookId(confidence, at('words'), looks)).toBe('words');
  expect(shownLookId(main, at('words'), looks)).toBe(LOOK_MAIN.id);
  expect(shownLookId({ ...stage, ownLayout: true }, at('words'), looks)).toBe(LOOK_STAGE.id);
  // One that is gone, or that is no stage look, leaves the screen as it is.
  expect(shownLookId(stage, at('gone'), looks)).toBe(LOOK_STAGE.id);
  expect(shownLookId(stage, at(LOOK_MAIN.id), looks)).toBe(LOOK_STAGE.id);
  // The service's own copy goes before the settings'.
  const kept = { ...words, name: 'As it was' };
  const live = { stageLook: 'words', resolved: { looks: [kept] } } as unknown as LiveState;
  expect(shownLook(stage, live, looks)?.name).toBe('As it was');
});
