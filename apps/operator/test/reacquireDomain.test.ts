import type { Output } from '@ordo/domain';
import { initialState } from '@ordo/live-state';
import type { OutputHealthEntry } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installOutputWindows, type OutputWindows } from '../src/services/outputs.ts';
import {
  fallbackLink,
  missingHandles,
  reacquireMissing,
  resetReacquire,
} from '../src/services/reacquire.ts';
import { EMPTY_SETTINGS } from '../src/core/libraryStore.ts';
import { markLaunched } from '../src/state/launched.ts';
import { useLibrary } from '../src/state/library.ts';
import * as confirm from '../src/components/Confirm.tsx';
import { useLive } from '../src/state/live.ts';

/**
 * Output windows after an operator reload in domain mode (op./outN. hosts, the venue setup; review
 * 2026-11-13): the BroadcastChannel probe cannot cross the role origins, so windows are looked up by their
 * stable names on what is known instead (launched from this browser session, connected to the hub).
 */

const out = (id: string, hostIndex: number): Output => ({
  id,
  name: `Audience ${hostIndex}`,
  kind: 'output',
  hostIndex,
  lookId: 'look-main',
  enabled: true,
  audioMaster: false,
  token: `tok-${id}`,
});
const connected = (id: string): OutputHealthEntry => ({
  outputId: id,
  connected: true,
  lastSeen: Date.now(),
  presented: 600,
  missed: 0,
  longTasks: 0,
  lateFlips: 0,
  cache: { ready: 1, total: 1 },
  gpuLost: 0,
  videoDropped: 0,
});

/** An existing output window on its own origin: reading its location throws, as cross-origin does. */
function outputWindow() {
  return {
    get location(): Location {
      throw new Error('cross-origin');
    },
    close: vi.fn(),
    focus: vi.fn(),
    closed: false,
  };
}
/** What window.open('', name) returns when no window has that name: a fresh blank one of our origin. */
function blankWindow() {
  return { location: { href: 'about:blank' }, close: vi.fn(), closed: false };
}

describe('re-acquiring output windows in domain mode', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { window: g.window, location: g.location, sessionStorage: g.sessionStorage };
  const store = new Map<string, string>();
  let ow: OutputWindows;
  let open: ReturnType<typeof vi.fn>;
  const ctl = {
    role: 'operate',
    hooks: {},
    core: { attachBroadcast: vi.fn(), attachWindow: vi.fn(), detachWindow: vi.fn(), setLaunched: vi.fn() },
  };

  beforeEach(() => {
    vi.useFakeTimers();
    resetReacquire();
    store.clear();
    g.sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    g.location = {
      hostname: 'op.church.example',
      search: '',
      protocol: 'https:',
      port: '',
      origin: 'https://op.church.example',
      pathname: '/',
    };
    open = vi.fn();
    g.window = {
      open,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      screen: { width: 1920, height: 1080 },
    };
    useLibrary.setState((s) => ({
      data: { ...s.data, settings: { ...EMPTY_SETTINGS, outputs: [out('o1', 1), out('o2', 2)] } },
    }));
    useLive.setState({ health: {}, hubConnected: true, authority: 'hub', state: initialState() });
    ctl.core.attachWindow.mockClear();
    ow = installOutputWindows(ctl as never);
  });

  afterEach(() => {
    ow.dispose();
    vi.useRealTimers();
    g.window = saved.window;
    g.location = saved.location;
    g.sessionStorage = saved.sessionStorage;
    useLibrary.setState((s) => ({ data: { ...s.data, settings: EMPTY_SETTINGS } }));
  });

  it('has no probe there, so a window is never confirmed by one', () => {
    expect(ow.canProbe).toBe(false);
    expect(ow.isConfirmedLocal('o1')).toBe(false);
  });

  it('the reconnect tag re-acquires the windows this session launched, by their names', async () => {
    markLaunched(true);
    open.mockImplementation(() => outputWindow());
    expect(await reacquireMissing(true)).toBe(2);
    expect(open).toHaveBeenCalledWith('', 'ordo-out-o1');
    expect(open).toHaveBeenCalledWith('', 'ordo-out-o2');
    expect(ctl.core.attachWindow).toHaveBeenCalledTimes(2);
    expect(ow.missing()).toEqual([]);
    expect(missingHandles(Date.now(), true).ids).toEqual([]);
  });

  it('the explicit actions try the windows the hub reports connected, too', async () => {
    useLive.setState({ health: { o2: connected('o2') } });
    open.mockImplementation(() => outputWindow());
    expect(await reacquireMissing(true)).toBe(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('', 'ordo-out-o2');
    // Without ids: the same outputs.
    ow.closeOne('o2');
    open.mockClear();
    expect(ow.reacquire()).toBe(1);
    expect(open).toHaveBeenCalledWith('', 'ordo-out-o2');
  });

  it('closes the blank window a name opens when no output window has it, and keeps it missing', async () => {
    useLive.setState({ health: { o1: connected('o1') } });
    const blank = blankWindow();
    open.mockReturnValue(blank);
    expect(await reacquireMissing(true)).toBe(0);
    vi.runOnlyPendingTimers();
    expect(blank.close).toHaveBeenCalled();
    expect(ow.missing().map((o) => o.id)).toEqual(['o1', 'o2']);
    expect(missingHandles(Date.now(), true).ids).toEqual(['o1']);
  });

  it('a gesture during the service only tries outputs launched here that the hub sees, once a minute', async () => {
    // Connected but not launched from this browser (another computer runs it): no blank window flashes.
    useLive.setState({ health: { o1: connected('o1') } });
    const t0 = 100_000;
    expect(missingHandles(t0).ids).toEqual([]);
    expect(await reacquireMissing(false, t0)).toBe(0);
    expect(open).not.toHaveBeenCalled();
    // Launched here and not connected (closed since): not tried either.
    markLaunched(true);
    useLive.setState({ health: {} });
    expect(missingHandles(t0).ids).toEqual([]);
    // Launched here and connected: re-acquired by name.
    useLive.setState({ health: { o1: connected('o1'), o2: connected('o2') } });
    open.mockImplementation(() => outputWindow());
    expect(await reacquireMissing(false, t0)).toBe(2);
    ow.closeOne('o1');
    open.mockClear();
    expect(await reacquireMissing(false, t0 + 1000)).toBe(0);
    expect(open).not.toHaveBeenCalled();
    expect(await reacquireMissing(false, t0 + 61_000)).toBe(1);
  });

  it('while this PC runs the service, a key re-acquires every output launched here: no hub is there to report them (bug 3)', async () => {
    // The operator tab was reloaded with the hub down: it holds no handle, and nothing says a window is connected.
    markLaunched(true);
    useLive.setState({
      health: {},
      hubConnected: false,
      authority: 'fallback',
      state: { ...useLive.getState().state, mode: 'live' },
    });
    const t0 = 100_000;
    expect(missingHandles(t0).ids).toEqual(['o1', 'o2']);
    expect(fallbackLink(useLibrary.getState().data.settings.outputs, {}, useLive.getState())).toEqual({
      held: 0,
      known: 2,
    });
    open.mockImplementation(() => outputWindow());
    expect(await reacquireMissing(false, t0)).toBe(2);
    expect(ctl.core.attachWindow).toHaveBeenCalledTimes(2);
    expect(
      fallbackLink(useLibrary.getState().data.settings.outputs, { o1: true, o2: true }, useLive.getState()),
    ).toEqual({ held: 2, known: 2 });
  });

  it('with the hub there, the warning still counts only what the hub reports or this tab holds', () => {
    markLaunched(true);
    useLive.setState({
      health: { o1: connected('o1') },
      hubConnected: true,
      authority: 'hub',
      state: { ...useLive.getState().state, mode: 'live' },
    });
    expect(fallbackLink(useLibrary.getState().data.settings.outputs, {}, useLive.getState())).toEqual({
      held: 0,
      known: 1,
    });
  });

  it('Relaunch takes over the windows a reload lost before closing and reopening them', async () => {
    markLaunched(true);
    const old = [outputWindow(), outputWindow()];
    open.mockImplementation((url: string) => (url === '' ? old.shift() : outputWindow()));
    const done = ow.relaunch();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    const calls = open.mock.calls.map((c) => [c[0] === '' ? '' : 'url', c[1]]);
    expect(calls.slice(0, 2)).toEqual([
      ['', 'ordo-out-o1'],
      ['', 'ordo-out-o2'],
    ]);
    expect(open.mock.calls.slice(2).map((c) => c[1])).toEqual(['ordo-out-o1', 'ordo-out-o2']);
  });

  it('Launch after a reload keeps the windows this session opened: takes them back, loads none again', async () => {
    markLaunched(true);
    useLive.setState({ health: { o1: connected('o1'), o2: connected('o2') } });
    const old = [outputWindow(), outputWindow()];
    open.mockImplementation((url: string) => (url === '' ? old.shift() : outputWindow()));
    const done = ow.launch();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(open.mock.calls.map((c) => c[0])).toEqual(['', '']);
    expect(ow.missing()).toEqual([]);
  });

  it('Launch opens the windows a reload did not leave, after the search closed its blank ones', async () => {
    markLaunched(true);
    useLive.setState({ health: { o1: connected('o1'), o2: connected('o2') } });
    const blanks = [blankWindow(), blankWindow()];
    const waiting = [...blanks];
    open.mockImplementation((url: string) => {
      if (url === '') return waiting.shift();
      for (const b of blanks) expect(b.close).toHaveBeenCalled();
      return outputWindow();
    });
    // The hub still has them as open, and this browser has not: it asks before it opens them here.
    const ask = vi.spyOn(confirm, 'confirmDialog').mockResolvedValue(true);
    const done = ow.launch();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockRestore();
    expect(open.mock.calls.slice(2).map((c) => c[1])).toEqual(['ordo-out-o1', 'ordo-out-o2']);
  });
});
