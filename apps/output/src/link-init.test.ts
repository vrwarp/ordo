import { describe, expect, it } from 'vitest';
import { linkInit } from './link-init.ts';

describe('the link init (guidance 65 T4)', () => {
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
