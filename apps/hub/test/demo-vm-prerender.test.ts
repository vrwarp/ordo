/**
 * The demo's VM hub follows the one pre-render switch (Q120 "one switch for all", B1 Track D step 5): it is the real
 * hub, configured only by its environment (apps/demo/src/vm-config.ts), which leaves ORDO_PRERENDER unset, so it is
 * `auto` and answers what PRERENDER_ON says, on after the release's switch commit, as a hub without LibreOffice (heavy
 * slides kept whole at import, pptx-whole-import.test.ts T4). The service-worker hub (`?hub=legacy`, apps/demo/src/hub.ts)
 * has no picture store or routes and keeps answering off.
 */
import { PRERENDER_ANCHORED, PRERENDER_ON } from '@ordo/domain/prerender.ts';
import type { HubCapabilities } from '@ordo/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { handle } from '../../demo/src/hub.ts';
import { VM_GUEST } from '../../demo/src/vm-config.ts';
import { localResolveCaps } from '../../operator/src/core/localResolve.ts';
import { prerenderConfig, prerenderMovingConfig } from '../src/config.ts';
import { EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

describe('the demo VM hub and the switch (Q120)', () => {
  it('sets no ORDO_PRERENDER, so it is auto and follows PRERENDER_ON, and runs without LibreOffice', () => {
    const env: Record<string, string> = VM_GUEST.env;
    expect(env.ORDO_PRERENDER).toBeUndefined();
    expect(env.ORDO_LIBREOFFICE).toBe('off');
    expect(prerenderConfig(env.ORDO_PRERENDER)).toEqual({ setting: 'auto', on: PRERENDER_ON, store: true });
  });

  it('a hub with its environment (no LibreOffice, auto) tells the operator what the switch says', async () => {
    const env: Record<string, string> = VM_GUEST.env;
    hub = await startHub({
      prerender: prerenderConfig(env.ORDO_PRERENDER),
      prerenderMoving: prerenderMovingConfig(env.ORDO_PRERENDER_MOVING),
      libreoffice: { mode: 'off', exe: '' },
    } as never);
    const caps = await (await login(hub.url, EDIT_PIN)).json<HubCapabilities>('/capabilities');
    expect(env.ORDO_PRERENDER_MOVING).toBeUndefined();
    expect(caps.prerender).toEqual({
      state: PRERENDER_ON ? 'on' : 'off',
      setting: 'auto',
      moving: PRERENDER_ON && PRERENDER_ANCHORED ? 'on' : 'off',
    });
    expect(caps.libreoffice.state).not.toBe('available');
  });

  it('QD1: the service-worker hub (?hub=legacy) stays off at the flip: its capabilities say off whatever PRERENDER_ON says, and the operator resolves its services without pictures or W33', async () => {
    const r = await handle(new Request('https://demo.invalid/ordo/api/v1/capabilities'));
    const caps = (await r.json()) as HubCapabilities;
    // no setting: it is not the hub's switch (auto would follow the constant), it is "no picture store here"
    expect(caps.prerender).toStrictEqual({ state: 'off' });
    // its services are resolved on the operator PC (no hub resolves them): never with pictures or the W33 line
    expect(localResolveCaps()).toEqual({ prerenderOn: false, pictures: false });
  });

  it('the service-worker hub, which stores no pictures, answers off', async () => {
    const r = await handle(new Request('https://demo.invalid/ordo/api/v1/capabilities'));
    expect(((await r.json()) as HubCapabilities).prerender).toEqual({ state: 'off' });
  });
});
