/**
 * `HubCapabilities.embeddedFonts` (C4, track B): whether the hub decodes a deck's embedded faces (`hub`,
 * ORDO_EMBEDDED_FONTS) and wants the browser parse to decode them too (`browser`, ORDO_BROWSER_FONTS under it). Optional
 * at the top level with its own `.catch`: a hub from before gives none, and a bad value never resets a sibling.
 */
import { describe, expect, it } from 'vitest';
import { HubCapabilities } from './api.ts';

describe('HubCapabilities.embeddedFonts', () => {
  it('is absent when the hub gives none (a hub from before)', () => {
    expect(HubCapabilities.parse({}).embeddedFonts).toBeUndefined();
  });

  it('parses what the hub says', () => {
    expect(HubCapabilities.parse({ embeddedFonts: { hub: true, browser: true } }).embeddedFonts).toEqual({
      hub: true,
      browser: true,
    });
    expect(HubCapabilities.parse({ embeddedFonts: { hub: true, browser: false } }).embeddedFonts).toEqual({
      hub: true,
      browser: false,
    });
  });

  it('a bad answer is absent, and the other fields are untouched', () => {
    const pptx = { pictures: true, reference: true, referencePdf: false, art: true };
    for (const bad of [5, null, 'on', { hub: 'yes', browser: true }, { hub: true }]) {
      const p = HubCapabilities.parse({ embeddedFonts: bad, pptx, prerender: { state: 'on' } });
      expect(p.embeddedFonts, JSON.stringify(bad)).toBeUndefined();
      expect(p.pptx).toEqual(pptx);
      expect(p.prerender.state).toBe('on');
    }
  });

  it('drops unknown fields inside it', () => {
    expect(
      HubCapabilities.parse({ embeddedFonts: { hub: false, browser: false, future: 1 } }).embeddedFonts,
    ).toEqual({ hub: false, browser: false });
  });
});
