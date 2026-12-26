import { HubConnection, OutputLink } from '@ordo/client';
import { LOOK_STAGE, LOOK_STREAM, type LiveState, type Look } from '@ordo/domain';
import type { OutputConfigRes } from '@ordo/protocol';
import { expect, it } from 'vitest';
import { liveState } from '../../../packages/renderer/src/fixtures.test-util.ts';
import type { LinkToMain } from './host-protocol.ts';
import { LinkCore } from './link-core.ts';
import { MemoryStreamStore } from './opfs.ts';

/** Black (design/31 W7) in the output link: the page covers the picture, in the colour its look has for nothing. */
async function covers(look: Look | undefined, ...blackouts: boolean[]) {
  const hub = new HubConnection({ role: 'output', appVersion: 't', url: 'ws://unused' });
  hub.start = () => undefined;
  hub.send = () => true;
  const link = new OutputLink({
    role: 'output',
    appVersion: 't',
    hub,
    fallback: null,
    outputId: 'o1',
    token: 't',
  });
  const posts: LinkToMain[] = [];
  const core = new LinkCore({
    link,
    store: new MemoryStreamStore(),
    json: { get: async () => undefined, set: async () => undefined },
    post: (m) => posts.push(m),
    width: 640,
    height: 360,
    testMode: true,
    fetchConfig: () => Promise.reject(new Error('offline')),
    fetchNetwork: () => Promise.reject(new Error('offline')),
  });
  const [render, asset] = [new MessageChannel(), new MessageChannel()];
  core.onPorts(render.port1, asset.port1, { link: 0, render: 0, asset: 0 });
  await core.start();
  core.applyConfig({
    output: { id: 'o1', name: 'Hall', kind: 'output', hostIndex: 1, lookId: look?.id ?? 'x', enabled: true },
    looks: look ? [look] : [],
    audio: {},
    general: {},
    fonts: [],
  } as unknown as OutputConfigRes);
  let seq = 10;
  for (const blackout of blackouts) {
    const { blackout: _, ...s }: LiveState = structuredClone(liveState());
    const state: LiveState = { ...s, seq: ++seq, ...(blackout ? { blackout } : {}) };
    hub.emit('state', { t: 'live.state', v: 1, seq, state });
    await new Promise((r) => setTimeout(r, 10));
  }
  for (const c of [render, asset]) {
    c.port1.close();
    c.port2.close();
  }
  return posts.flatMap((p) => (p.t === 'cover' ? [p.color] : []));
}

it('covers the picture while the screens are black, and says so once', async () => {
  const black = { r: 0, g: 0, b: 0, a: 1 };
  expect(await covers(undefined, false, true, true, false)).toEqual([null, black, null]);
});
it('covers a keyed screen in its key, which shows the video under it', async () => {
  expect(await covers(LOOK_STREAM, true)).toEqual([null, LOOK_STREAM.clearColor]);
});
it('leaves the platform’s own screen as it is', async () => {
  expect(await covers(LOOK_STAGE, true)).toEqual([null]);
});
