/**
 * Launch in the Ordo desktop app on a computer with one display (services/outputs.ts `mayCover`; design/15 "Launching
 * screens"): full-screen windows there cover Booth and have no title bar, so it asks first and offers small windows.
 */
import type { Output } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as confirm from '../src/components/Confirm.tsx';
import { installOutputWindows, type OutputWindows, useLaunch } from '../src/services/outputs.ts';
import { useLibrary } from '../src/state/library.ts';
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
const display = (left: number) => ({ label: `D${left}`, left, top: 0, width: 1920, height: 1080 });

describe('Launch in the desktop app', () => {
  const library = useLibrary.getState();
  const launch = useLaunch.getState();
  let ow: OutputWindows;
  let open: ReturnType<typeof vi.fn>;
  let w: {
    closed: boolean;
    close: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    location: object;
  };
  let displays: object[];
  const ask = vi.spyOn(confirm, 'choiceDialog');
  const features = () => String(open.mock.lastCall![2]);

  beforeEach(() => {
    ask.mockReset();
    displays = [display(0)];
    open = vi.fn((href: string) => {
      w = { closed: false, close: vi.fn(), focus: vi.fn(), location: { href } };
      return w;
    });
    vi.stubGlobal('window', {
      open,
      screen: { width: 1920, height: 1080 },
      getScreenDetails: async () => ({ screens: displays }),
    });
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/150.0.0.0 Electron/45.5.0 Safari/537.36' });
    vi.stubGlobal('location', new URL('http://127.0.0.1:8090/'));
    const data = library.data;
    useLibrary.setState({
      loaded: true,
      attempted: true,
      source: 'hub',
      data: { ...data, settings: { ...data.settings, outputs: [OUTPUT] } },
    });
    useLaunch.setState({ ...launch, simulated: false });
    ow = installOutputWindows({
      role: 'operate',
      hooks: {},
      core: { attachBroadcast: vi.fn(), attachWindow: vi.fn(), detachWindow: vi.fn(), setLaunched: vi.fn() },
    } as never);
  });
  afterEach(() => {
    ow.dispose();
    useLibrary.setState(library, true);
    useLaunch.setState(launch, true);
    useToasts.setState({ list: [] });
    vi.unstubAllGlobals();
  });

  it('asks on the only display, and opens nothing on Cancel', async () => {
    ask.mockResolvedValueOnce('cancel');
    await ow.launch();
    expect(ask.mock.calls[0]![0].title).toBe('This computer has one display');
    expect(open).not.toHaveBeenCalled();
    expect(useLaunch.getState().busy).toBe(false);
  });

  it('opens small windows when told to, and remembers it as Setup does', async () => {
    ask.mockResolvedValueOnce('small');
    await ow.launch();
    expect(features()).not.toContain('fullscreen');
    expect(useLaunch.getState().simulated).toBe(true);
    w.closed = true;
    await ow.launch();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('opens full screen when told to, and does not ask again', async () => {
    ask.mockResolvedValueOnce('full');
    await ow.launch();
    expect(features()).toContain('fullscreen');
    await ow.relaunch();
    expect(open).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('Relaunch asks before it closes anything', async () => {
    ask.mockResolvedValueOnce('full');
    await ow.launch();
    const held = w;
    (ow as unknown as { coverOk: boolean }).coverOk = false;
    ask.mockResolvedValueOnce('cancel');
    await ow.relaunch();
    expect(held.close).not.toHaveBeenCalled();
  });

  it('asks nothing with a second display, or in a browser', async () => {
    displays = [display(0), display(1920)];
    await ow.launch();
    expect(features()).toContain('fullscreen');
    w.closed = true;
    displays = [display(0)];
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/150.0.0.0 Safari/537.36' });
    await ow.launch();
    expect(features()).toContain('fullscreen');
    expect(ask).not.toHaveBeenCalled();
  });
});
