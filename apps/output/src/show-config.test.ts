import { expect, it } from 'vitest';
import { showConfig } from './show-config.ts';

it('moves generated backgrounds in a show only when told to', () => {
  expect(showConfig('s').motion).toBeUndefined();
  expect(showConfig('s', true).motion).toEqual({ enabled: true, moving: true });
});
