import type { Slide } from '@ordo/domain';
import { expect, it } from 'vitest';
import { withItsBackground } from '../src/views/editor/ops/deckLook.ts';

it('a slide taken from another deck keeps the background that deck gave it', () => {
  const s = { id: 's', objects: [] } as Slide;
  expect(withItsBackground(s, { backgroundMediaId: 'amber' }).backgroundMediaId).toBe('amber');
  expect(
    withItsBackground({ ...s, backgroundMediaId: 'own' }, { backgroundMediaId: 'amber' }).backgroundMediaId,
  ).toBe('own');
  expect(withItsBackground(s, {})).toBe(s);
});
