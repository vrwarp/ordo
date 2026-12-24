import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HUB_UNSAVED_TITLE, HubStorageNotice, hubUnsavedShown } from '../src/views/live/HubStorageBanner.tsx';

/*
 * ADR 0019: a hub whose disk is full keeps the service running in memory and says so with its health
 * (`health.summary` `hub.unsaved`). The live view shows that as a red banner for as long as the hub says it.
 */
describe('the hub storage banner', () => {
  it('shows nothing while the hub saves, and while the hub is gone (this PC carries the service then)', () => {
    expect(hubUnsavedShown({ hubUnsaved: undefined, hubConnected: true })).toBe(false);
    expect(hubUnsavedShown({ hubUnsaved: 1_798_000_000_000, hubConnected: false })).toBe(false);
  });

  it('is a red alert while the hub cannot save', () => {
    expect(hubUnsavedShown({ hubUnsaved: 1_798_000_000_000, hubConnected: true })).toBe(true);
    const shown = renderToStaticMarkup(createElement(HubStorageNotice));
    expect(shown).toContain('data-hub-unsaved');
    expect(shown).toContain('role="alert"');
    expect(shown).toContain('banner red');
    expect(shown).toContain(HUB_UNSAVED_TITLE);
    expect(shown).toMatch(/Do not restart the hub/);
  });
});
