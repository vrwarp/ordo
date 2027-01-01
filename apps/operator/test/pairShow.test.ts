/**
 * "Present on another computer" when the way between the two is not there for a while (services/pairShow.ts): the speaker's
 * core and the room computer's link as they are, over the hub's own relay, with a network that can be taken away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FallbackClient, FallbackHost, HubConnection, OutputLink, portEndpoint } from '@ordo/client';
import type { LiveState } from '@ordo/domain';
import { initialState } from '@ordo/live-state';
import { Pairing } from '../../hub/src/pairing.ts';
import { PairEndpoint } from '../../output/src/pair-bus.ts';
import type { Controller } from '../src/services/controller.ts';

vi.mock('../src/state/session.ts', () => ({ pageScope: () => 'maria', setShowEnd: () => undefined }));
vi.mock('../src/state/copies.ts', () => ({
  SHOW_MARK: 'ordo.show',
  tellShows: () => undefined,
  forgetShow: async () => undefined,
  holdShow: () => undefined,
  letShowGo: async () => undefined,
  showOver: async () => undefined,
}));
const { endShow, resumeShow, useShow } = await import('../src/services/show.ts');
const { presentOnPair, resumePair } = await import('../src/services/pairShow.ts');

const all = { kind: 'all' } as const;
const DECK = { id: 'deck', title: 'Placeholder deck' };
type Args = ConstructorParameters<typeof Pairing>;
const hubOf = () =>
  new Pairing(
    { presentations: { must: () => DECK, get: () => DECK }, access: { on: false } } as unknown as Args[0],
    {} as Args[1],
  );

let hub = hubOf();
let secret = '';
/** The speaker's network, the room's, or neither. `hang`: a request gets no answer, as over a connection that is gone. */
let off: { speaker?: 'fail' | 'hang'; room?: 'fail' } = {};

async function answer(path: string, init: RequestInit): Promise<Response> {
  const url = new URL(path, 'http://hub.test');
  const [, , , ...at] = url.pathname.split('/');
  const fromRoom = at[0] === 'pair' && init.method !== 'DELETE';
  const how = fromRoom ? off.room : off.speaker;
  const signal = init.signal ?? undefined;
  if (how === 'hang')
    await new Promise((_, no) => signal?.addEventListener('abort', () => no(new Error('aborted'))));
  if (how) throw new TypeError('Failed to fetch');
  const after = Number(url.searchParams.get('after') ?? 0);
  const wait = url.searchParams.has('wait') ? Number(url.searchParams.get('wait')) : undefined;
  const body = () => JSON.parse(String(init.body)) as unknown;
  const json = (v: unknown) => Response.json(v);
  const none = () => new Response(null, { status: 204 });
  try {
    if (at[0] === 'pair') {
      const id = at[1]!;
      if (init.method === 'DELETE') hub.revoke(id, all);
      else if (at[2] === 'reply') hub.sendToSpeaker(id, secret, body());
      else return await cut(hub.pollForRoom(id, secret, after, wait, signal), 'room', signal);
      return none();
    }
    const id = at[2]!;
    if (at[3] === 'send') {
      hub.sendToRoom(id, all, body());
      return none();
    }
    return await cut(hub.pollForSpeaker(id, all, after, wait, signal), 'speaker', signal);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (!status) throw e;
    return Response.json({ error: { code: 'pair_ended', message: 'ended' } }, { status });
  }

  /** A poll that waits is cut when the network goes. */
  async function cut(poll: Promise<unknown>, who: 'speaker' | 'room', end?: AbortSignal): Promise<Response> {
    let t: ReturnType<typeof setInterval> | undefined;
    try {
      const gone = new Promise<never>((_, no) => {
        t = setInterval(() => {
          if (off[who] === 'fail' || end?.aborted) no(new TypeError('Failed to fetch'));
        }, 20);
      });
      return json(await Promise.race([poll, gone]));
    } finally {
      clearInterval(t);
    }
  }
}

/** The state a slide further on. */
const at = (seq: number): LiveState => ({ ...initialState(), seq });

/** The page of the speaker: its core's side of the bus, as WindowPorts has it. */
function speaker(seq: number) {
  const host = new FallbackHost();
  host.activate(at(seq));
  let now = seq;
  const ctl = {
    role: 'edit',
    core: {
      attachPort: (id: string, port: MessagePort) => host.registerEndpoint(id, portEndpoint(port)),
      detachPort: (id: string) => host.unregister(id),
      attachWindow: () => undefined,
      detachWindow: () => undefined,
    },
    startShow: () => undefined,
    endShow: () => undefined,
    dispatch: vi.fn(),
  } as unknown as Controller;
  const press = () => {
    now++;
    host.broadcastDelta(
      { t: 'live.delta', v: 1, seq: now, fromSeq: now - 1, event: { k: 'endService', at: now } },
      at(now),
    );
  };
  return { ctl, host, press };
}

/** The room computer: its link as the output's worker makes it, and its health every second. */
function room(id: string) {
  const ended = vi.fn();
  const endpoint = new PairEndpoint(id, ended);
  const link = new OutputLink({
    role: 'output',
    appVersion: '0',
    outputId: `pair-${id}`,
    hubless: true,
    hub: new HubConnection({ role: 'output', appVersion: '0', url: 'ws://hub.test/ws' }),
    fallback: new FallbackClient({ endpoint, outputId: `pair-${id}` }),
  });
  link.start();
  const t = setInterval(() => link.sendHealth({} as Parameters<OutputLink['sendHealth']>[0]), 1000);
  return {
    ended,
    endpoint,
    seq: () => link.state.seq,
    close: () => {
      clearInterval(t);
      link.stop();
      endpoint.close();
    },
  };
}

const kept = new Map<string, string>();
let done: (() => void)[] = [];
beforeEach(() => {
  hub = hubOf();
  off = {};
  kept.clear();
  done = [];
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) => answer(path, init));
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
});
afterEach(() => {
  for (const f of done) f();
  vi.unstubAllGlobals();
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = (ok: () => boolean, ms: number) => vi.waitFor(() => expect(ok()).toBe(true), { timeout: ms });

function paired() {
  const made = hub.create(DECK.id, {}, all);
  secret = hub.claim(made.code, '127.0.0.1').secret;
  const there = room(made.id);
  const here = speaker(5);
  done.push(
    () => endShow(here.ctl),
    there.close,
    () => here.host.dispose(),
  );
  return { id: made.id, here, there };
}

describe('a show on a room computer', () => {
  it('gives the room the slide that was pressed while the network was away, by itself', async () => {
    const { id, here, there } = paired();
    expect(presentOnPair(here.ctl, id, DECK.id)).toBe(true);
    await until(() => there.seq() === 5, 3000);
    off = { speaker: 'fail' };
    here.press();
    await sleep(1000);
    expect(there.seq()).toBe(5);
    off = {};
    await until(() => there.seq() === 6, 5000);
    expect(useShow.getState()).toMatchObject({ windowClosed: false });
  });

  it('says so when the room is not reached, and the room follows again after any time', async () => {
    const { id, here, there } = paired();
    presentOnPair(here.ctl, id, DECK.id);
    await until(() => there.seq() === 5, 3000);
    expect(!!useShow.getState().pairAway).toBe(false);
    // Nothing is answered: what a phone that left the building's network sees.
    off = { speaker: 'hang', room: 'fail' };
    here.press();
    await until(() => !!useShow.getState().pairAway, 10_000);
    here.press();
    await sleep(2000);
    expect(there.seq()).toBe(5);
    off = {};
    await until(() => there.seq() === 7, 12_000);
    await until(() => !useShow.getState().pairAway, 3000);
    here.press();
    await until(() => there.seq() === 8, 2000);
    expect(there.ended).not.toHaveBeenCalled();
  });

  it('takes the room up again after the page was loaded again, without the keys from before, and End ends it there', async () => {
    const { id, here, there } = paired();
    hub.sendToSpeaker(id, secret, { t: 'pair.key', action: 'next' });
    kept.set(
      'ordo.show',
      JSON.stringify({ id: 'show-1', deckId: DECK.id, where: 'pair', pairId: id, scope: 'maria' }),
    );
    resumeShow(here.ctl);
    resumePair(here.ctl);
    expect(useShow.getState()).toMatchObject({ where: 'pair', windowClosed: false });
    await until(() => there.seq() === 5, 3000);
    here.press();
    await until(() => there.seq() === 6, 2000);
    expect(here.ctl.dispatch).not.toHaveBeenCalled();
    hub.sendToSpeaker(id, secret, { t: 'pair.key', action: 'next' });
    await until(() => vi.mocked(here.ctl.dispatch).mock.calls.length === 1, 2000);

    // The network is away at the very end: the room's screen goes as soon as it is back.
    off = { speaker: 'fail' };
    endShow(here.ctl);
    await sleep(300);
    expect(there.ended).not.toHaveBeenCalled();
    off = {};
    await until(() => there.ended.mock.calls.length === 1, 6000);
  });

  it('says that it is over when the room computer ended it', async () => {
    const { id, here, there } = paired();
    presentOnPair(here.ctl, id, DECK.id);
    await until(() => there.seq() === 5, 3000);
    hub.end(id, secret);
    await until(() => useShow.getState().windowClosed, 3000);
    expect(!!useShow.getState().pairAway).toBe(false);
  });

  it('goes on in the same room with another start of the show', async () => {
    const { id, here, there } = paired();
    presentOnPair(here.ctl, id, DECK.id);
    await until(() => there.seq() === 5, 3000);
    presentOnPair(here.ctl, id, DECK.id);
    here.press();
    await until(() => there.seq() === 6, 5000);
    expect(there.ended).not.toHaveBeenCalled();
    expect(useShow.getState()).toMatchObject({ where: 'pair', windowClosed: false });
  });
});
