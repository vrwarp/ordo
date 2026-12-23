/** Font matches: the capability that offers them (absent on an older hub and the demo) and the request's bounds. */
import { describe, expect, it } from 'vitest';
import { FontMatchesReq, HubCapabilities, LEGACY_CAPABILITIES } from './api.ts';

describe('HubCapabilities.fontMatches', () => {
  it('is true or absent, whatever a hub answers, and never resets another field', () => {
    expect(HubCapabilities.parse({ fontMatches: true }).fontMatches).toBe(true);
    for (const v of [undefined, false, 'yes', 1, null, {}]) {
      const p = HubCapabilities.parse({ fontMatches: v, pdf: true });
      expect(p.fontMatches, JSON.stringify(v)).toBeUndefined();
      expect(p.pdf).toBe(true);
    }
    expect(LEGACY_CAPABILITIES.fontMatches).toBeUndefined();
  });
});

describe('FontMatchesReq', () => {
  it('takes 1 to 50 family names and nothing else (the client never names a target)', () => {
    expect(FontMatchesReq.parse({ families: ['Avenir', 'Futura'] })).toEqual({
      families: ['Avenir', 'Futura'],
    });
    const bad = [
      {},
      { families: [] },
      { families: [''] },
      { families: ['x'.repeat(301)] },
      { families: Array.from({ length: 51 }, (_, i) => `F${i}`) },
      { families: 'Avenir' },
      { families: ['Avenir'], target: 'Geom' },
    ];
    for (const b of bad)
      expect(FontMatchesReq.safeParse(b).success, JSON.stringify(b).slice(0, 60)).toBe(false);
  });
});
