import { describe, expect, it } from 'vitest';
import { linkInit } from './link-init.ts';

describe('the link init', () => {
  const ch = new MessageChannel();
  const base = {
    outputId: 'o1',
    token: 't',
    width: 1920,
    height: 1080,
    testMode: true,
    generation: 0,
    bridge: ch.port2,
    busPort: undefined,
    reloadReason: 'r',
  };
  // The keys main's init carried before B1 (host.ts startLink): pictures on adds none.
  const MAIN_KEYS = [
    't',
    'outputId',
    'token',
    'width',
    'height',
    'testMode',
    'generation',
    'bridge',
    'busPort',
    'reloadReason',
  ];

  it('pictures on or the switch absent: the init is main’s, key for key', () => {
    for (const picture of [undefined, 'on'] as const) {
      const init = linkInit({ ...base, picture });
      expect('picture' in init).toBe(false);
      expect(Object.keys(init)).toEqual(MAIN_KEYS);
    }
  });

  it("track G ?arm=wait: the init carries arm 'wait' on every generation; absent, no key (main's init)", () => {
    expect('arm' in linkInit({ ...base, picture: undefined, arm: undefined })).toBe(false);
    expect(linkInit({ ...base, picture: undefined, arm: 'wait' }).arm).toBe('wait');
    expect(linkInit({ ...base, generation: 2, picture: undefined, arm: 'wait' })).toMatchObject({
      arm: 'wait',
      generation: 2,
    });
  });

  it('a show window says so; every other init carries no such key', () => {
    expect('show' in linkInit({ ...base, picture: undefined, show: false })).toBe(false);
    expect(linkInit({ ...base, picture: undefined, show: true }).show).toBe(true);
    expect('moving' in linkInit({ ...base, picture: undefined, show: true })).toBe(false);
    expect(linkInit({ ...base, picture: undefined, show: true, moving: true }).moving).toBe(true);
    expect('moving' in linkInit({ ...base, picture: undefined, moving: true })).toBe(false);
  });

  it("?picture=off: the init carries picture 'off', on every generation", () => {
    expect(linkInit({ ...base, picture: 'off' }).picture).toBe('off');
    expect(linkInit({ ...base, generation: 3, picture: 'off' })).toMatchObject({
      picture: 'off',
      generation: 3,
      reloadReason: undefined,
    });
    ch.port1.close();
    ch.port2.close();
  });
});
