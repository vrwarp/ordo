/**
 * Launch pressed before the library has loaded (services/outputs.ts; design/15 "Launching screens"):
 * the screens are not known yet, so it says the library is still loading and to press again, never "No
 * screens yet" (seen on a loaded machine when Launch was pressed as the live view appeared: the PR #27
 * fallback-leave verify). When the hub did not answer and there is no saved copy, it says that instead (the
 * review of the merge). Once the library has loaded with no screens, it says there are none; with
 * one, it opens its window, and pressed again it leaves that window as it is.
 */
import type { Output } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installOutputWindows,
  LAUNCH_ALL_OFF_TEXT,
  LAUNCH_LOADING_TEXT,
  LAUNCH_UNLOADED_TEXT,
  type OutputWindows,
} from '../src/services/outputs.ts';
import * as confirm from '../src/components/Confirm.tsx';
import { useLibrary } from '../src/state/library.ts';
import { useLive } from '../src/state/live.ts';
import { useToasts } from '../src/state/toasts.ts';

const OUTPUT: Output = {
  id: 'out-a',
  name: 'Audience',
  kind: 'output',
  hostIndex: 1,
  lookId: 'look-main',
  enabled: true,
  audioMaster: false,
  token: 'tok-a',
};

function controller() {
  return {
    role: 'operate',
    hooks: {},
    core: { attachBroadcast: vi.fn(), attachWindow: vi.fn(), detachWindow: vi.fn(), setLaunched: vi.fn() },
  };
}

const texts = () => useToasts.getState().list.map((t) => t.text);

const loadedWith = (outputs: Output[]) => {
  const data = useLibrary.getState().data;
  useLibrary.setState({
    loaded: true,
    attempted: true,
    source: 'hub',
    data: { ...data, settings: { ...data.settings, outputs } },
  });
};

describe('Launch', () => {
  const store = new Map<string, string>();
  const origWindow = (globalThis as unknown as { window?: unknown }).window;
  const origSessionStorage = (globalThis as unknown as { sessionStorage?: unknown }).sessionStorage;
  const library = useLibrary.getState();
  let ow: OutputWindows | undefined;
  let open: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    store.clear();
    useToasts.setState({ list: [] });
    (globalThis as unknown as { sessionStorage: unknown }).sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    };
    open = vi.fn().mockReturnValue({ closed: false, close: vi.fn(), focus: vi.fn() });
    (globalThis as unknown as { window: unknown }).window = {
      open,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      screen: { width: 1920, height: 1080 },
    };
    vi.stubGlobal('location', new URL('http://127.0.0.1:8090/'));
    ow = installOutputWindows(controller() as never);
  });

  afterEach(() => {
    ow?.dispose();
    ow = undefined;
    useLibrary.setState(library, true);
    useToasts.setState({ list: [] });
    vi.unstubAllGlobals();
    (globalThis as unknown as { window: unknown }).window = origWindow;
    (globalThis as unknown as { sessionStorage: unknown }).sessionStorage = origSessionStorage;
  });

  it('says the library is still loading, opens nothing, and does not claim that there are no screens', async () => {
    useLibrary.setState({ loaded: false, attempted: false, source: 'none' });
    expect(useLibrary.getState().data.settings.outputs).toEqual([]);
    await ow?.launch();
    expect(texts()).toEqual([LAUNCH_LOADING_TEXT]);
    expect(LAUNCH_LOADING_TEXT).toContain('still loading');
    expect(texts().join()).not.toContain('No screens yet');
    expect(open).not.toHaveBeenCalled();
  });

  it('when the hub did not answer and there is no saved copy, it says so, not that the library is loading', async () => {
    // The core tried its saved copy and the hub, and has neither (state/library.ts `attempted`): "press again in
    // a moment" would never come true. It loads again when the hub connects (core/engine.ts, on welcome).
    useLibrary.setState({ loaded: false, attempted: true, source: 'none', error: 'Failed to fetch' });
    await ow?.launch();
    expect(texts()).toEqual([LAUNCH_UNLOADED_TEXT]);
    expect(LAUNCH_UNLOADED_TEXT).toContain('no saved copy');
    expect(texts()).not.toContain(LAUNCH_LOADING_TEXT);
    expect(texts().join()).not.toContain('No screens yet');
    expect(open).not.toHaveBeenCalled();
  });

  it('once loaded with no screens it says so', async () => {
    loadedWith([]);
    await ow?.launch();
    expect(texts()).toEqual(['No screens yet. Add one in Settings → Screens.']);
    expect(open).not.toHaveBeenCalled();
  });

  it('once loaded with an output, Launch opens its window and says nothing of loading', async () => {
    loadedWith([OUTPUT]);
    await ow?.launch();
    expect(open).toHaveBeenCalledTimes(1);
    expect(texts()).not.toContain(LAUNCH_LOADING_TEXT);
    expect(texts().join()).not.toContain('No screens yet');
  });

  it('with every screen turned off it says that, not that there are none', async () => {
    loadedWith([{ ...OUTPUT, enabled: false }]);
    await ow?.launch();
    expect(texts()).toEqual([LAUNCH_ALL_OFF_TEXT]);
    expect(open).not.toHaveBeenCalled();
  });

  it('asks before it takes a screen from another computer, and leaves it there on Cancel', async () => {
    loadedWith([OUTPUT]);
    const live = useLive.getState();
    useLive.setState({ hubConnected: true, health: { 'out-a': { connected: true } } as never });
    const ask = vi.spyOn(confirm, 'confirmDialog').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    try {
      await ow?.launch();
      expect(ask.mock.calls[0]![1]).toContain('Audience is open in another tab or on another computer');
      expect(open).not.toHaveBeenCalled();
      await ow?.launch();
      expect(open).toHaveBeenCalledTimes(1);
      // It is open here now: nothing to ask.
      await ow?.launch();
      expect(ask).toHaveBeenCalledTimes(2);
    } finally {
      ask.mockRestore();
      useLive.setState(live, true);
    }
  });

  /** A window that has loaded the page it was opened with. */
  const page = () => {
    const w = { closed: false, close: vi.fn(), focus: vi.fn(), location: { href: '' } };
    open.mockImplementation((url: string) => {
      w.location.href = url;
      return w;
    });
    return w;
  };

  it('pressed again it brings an open screen to the front and does not load it again', async () => {
    loadedWith([OUTPUT]);
    const w = page();
    await ow?.launch();
    // The page added to its own address (a test query, the lectern view): it is still this screen's page.
    w.location.href += '&view=lectern';
    w.focus.mockClear();
    useToasts.setState({ list: [] });
    await ow?.launch();
    expect(open).toHaveBeenCalledTimes(1);
    expect(w.focus).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual(['The screen is already open.']);
  });

  it('loads a window again that is closed, or that shows another page', async () => {
    loadedWith([OUTPUT]);
    const w = page();
    await ow?.launch();
    w.closed = true;
    await ow?.launch();
    expect(open).toHaveBeenCalledTimes(2);
    w.closed = false;
    // Its link was reset: the old address no longer signs in.
    loadedWith([{ ...OUTPUT, token: 'tok-b' }]);
    await ow?.launch();
    expect(open).toHaveBeenCalledTimes(3);
  });

  it('Relaunch closes an open screen and loads it again', async () => {
    loadedWith([OUTPUT]);
    const w = page();
    await ow?.launch();
    await ow?.relaunch();
    expect(w.close).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('with the window blocked it says only that', async () => {
    loadedWith([OUTPUT]);
    open.mockReturnValue(null);
    await ow?.launch();
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toContain('blocked the window');
  });
});
