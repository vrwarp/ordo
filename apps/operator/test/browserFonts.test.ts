/**
 * C4 (track B), the operator's side: the browser parse decodes a deck's embedded faces only when the hub says so
 * (`decodesFontsHere`: `HubCapabilities.embeddedFonts.browser`, ORDO_BROWSER_FONTS under ORDO_EMBEDDED_FONTS). An
 * unknown answer, a hub from before and any other value are no.
 */
import { type HubCapabilities, LEGACY_CAPABILITIES } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { decodesFontsHere } from '../src/lib/pptxImport.ts';

const caps = (embeddedFonts: unknown): HubCapabilities =>
  ({ ...LEGACY_CAPABILITIES, ...(embeddedFonts === undefined ? {} : { embeddedFonts }) }) as HubCapabilities;

describe('decodesFontsHere', () => {
  it('is yes only when the hub answers browser: true', () => {
    expect(decodesFontsHere(caps({ hub: true, browser: true }))).toBe(true);
  });
  it('is no with no answer, a hub from before, B off, and any other value', () => {
    expect(decodesFontsHere(undefined)).toBe(false);
    expect(decodesFontsHere(LEGACY_CAPABILITIES)).toBe(false);
    for (const v of [
      undefined,
      null,
      { hub: true, browser: false },
      { hub: false, browser: false },
      { browser: 'true' },
      1,
    ])
      expect(decodesFontsHere(caps(v)), JSON.stringify(v)).toBe(false);
  });
});
