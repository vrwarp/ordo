/**
 * ORDO_BROWSER_FONTS (C4, track B): the browser's parse decodes a deck's embedded faces and the hub keeps that scene
 * when the faces match its own. Read once at start like ORDO_EMBEDDED_FONTS (`switchConfig`), `auto` follows
 * pptx-scene's `BROWSER_FONTS_ON`, and it is effective only under ORDO_EMBEDDED_FONTS (`browserFontsOn`). Operators
 * learn it from `GET /capabilities` (`embeddedFonts`). The tests compare with the IMPORTED constant and inject both
 * values.
 */
import { readFileSync } from 'node:fs';
import type { HubCapabilities } from '@ordo/protocol';
import { BROWSER_FONTS_ON } from '@ordo/pptx-scene/version.ts';
import { afterAll, describe, expect, it } from 'vitest';
import {
  browserFontsConfig,
  browserFontsOn,
  embeddedFontsConfig,
  loadConfig,
  logSwitch,
} from '../src/config.ts';
import { EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';

describe('ORDO_BROWSER_FONTS', () => {
  it('auto/on/off as every B2-B5 switch; auto follows the constant, which is injected', () => {
    for (const v of [undefined, '', ' auto '])
      expect(browserFontsConfig(v)).toEqual({ setting: 'auto', on: BROWSER_FONTS_ON });
    expect(browserFontsConfig(undefined, true).on).toBe(true);
    expect(browserFontsConfig(undefined, false).on).toBe(false);
    for (const v of ['on', '1', 'TRUE', 'yes'])
      expect(browserFontsConfig(v, false)).toEqual({ setting: 'on', on: true });
    for (const v of ['off', '0', 'false', 'No'])
      expect(browserFontsConfig(v, true)).toEqual({ setting: 'off', on: false });
    const odd = browserFontsConfig('maybe', true);
    expect(odd).toMatchObject({ setting: 'auto', on: true });
    expect(odd.warning).toBe('ORDO_BROWSER_FONTS is neither auto, on nor off ("maybe"): auto');
  });

  it('loadConfig carries it; the start-up line names it', () => {
    expect(loadConfig({}).browserFonts).toEqual({ setting: 'auto', on: BROWSER_FONTS_ON });
    expect(loadConfig({ ORDO_BROWSER_FONTS: 'on' }).browserFonts.on).toBe(true);
    expect(loadConfig({ ORDO_BROWSER_FONTS: 'off' }).browserFonts.on).toBe(false);
    const out: string[] = [];
    logSwitch(browserFontsConfig('on', false), 'ORDO_BROWSER_FONTS', {
      info: (_o: unknown, m?: unknown) => {
        out.push(String(m));
      },
      warn: () => {},
    });
    expect(out).toEqual(['ORDO_BROWSER_FONTS=on: on']);
  });

  it('is effective only under ORDO_EMBEDDED_FONTS', () => {
    const cfg = (e: string, b: string) => ({
      embeddedFonts: embeddedFontsConfig(e, true),
      browserFonts: browserFontsConfig(b, true),
    });
    expect(browserFontsOn(cfg('on', 'on'))).toBe(true);
    expect(browserFontsOn(cfg('off', 'on'))).toBe(false);
    expect(browserFontsOn(cfg('on', 'off'))).toBe(false);
    expect(browserFontsOn(cfg('off', 'off'))).toBe(false);
    expect(browserFontsOn({})).toBe(false);
  });

  it('docs/design/12-hub.md documents it in Configuration', () => {
    const doc = readFileSync(new URL('../../../docs/design/12-hub.md', import.meta.url), 'utf8');
    const start = doc.indexOf('\n## Configuration\n');
    const end = doc.indexOf('\n## ', start + 1);
    const flat = doc.slice(start + 1, end < 0 ? undefined : end).replace(/\s+/g, ' ');
    const at = flat.indexOf('`ORDO_BROWSER_FONTS` (');
    expect(at).toBeGreaterThanOrEqual(0);
    const para = flat.slice(at, at + 1600);
    for (const word of [
      '`auto`',
      '`on`',
      '`off`',
      '`BROWSER_FONTS_ON`',
      'ORDO_EMBEDDED_FONTS',
      'read once at start',
      'warning',
    ])
      expect(para, word).toContain(word);
  });
});

describe('GET /capabilities says embeddedFonts', () => {
  const hubs: TestHub[] = [];
  afterAll(async () => {
    for (const h of hubs) await h.cleanup();
  });
  it.each([
    ['on', 'on', { hub: true, browser: true }],
    ['on', 'off', { hub: true, browser: false }],
    ['off', 'on', { hub: false, browser: false }],
  ] as const)('ORDO_EMBEDDED_FONTS=%s ORDO_BROWSER_FONTS=%s', async (e, b, want) => {
    const hub = await startHub({
      embeddedFonts: embeddedFontsConfig(e),
      browserFonts: browserFontsConfig(b),
    });
    hubs.push(hub);
    const caps = await (await login(hub.url, EDIT_PIN)).json<HubCapabilities>('/capabilities');
    expect(caps.embeddedFonts).toEqual(want);
  });
});
