import { LEGACY_CAPABILITIES } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { pictureInit, picturesOn, shouldRestart } from './picture-gate.ts';

describe('the B1 picture gate (guidance 65)', () => {
  it('is on only for the switch on AND the hub saying on; anything unknown is off', () => {
    expect(picturesOn('on', 'on')).toBe(true);
    expect(picturesOn('off', 'on')).toBe(false);
    expect(picturesOn('on', undefined)).toBe(false); // not fetched yet, or the fetch failed
    expect(picturesOn('on', 'off')).toBe(false);
    expect(picturesOn('on', 'maybe')).toBe(false);
    expect(picturesOn('on', {})).toBe(false);
    expect(picturesOn('on', LEGACY_CAPABILITIES.prerender.state)).toBe(false); // the legacy demo hub
    expect(picturesOn('off', undefined)).toBe(false);
  });

  it('adds the init field only for ?picture=off', () => {
    expect(pictureInit(undefined)).toEqual({});
    expect('picture' in pictureInit('on')).toBe(false);
    expect(pictureInit('off')).toEqual({ picture: 'off' });
  });

  it('drops a restart request for a generation that no longer runs (guidance 61 T4)', () => {
    expect(shouldRestart(undefined, 4)).toBe(true);
    expect(shouldRestart(4, 4)).toBe(true);
    expect(shouldRestart(3, 4)).toBe(false);
  });
});
