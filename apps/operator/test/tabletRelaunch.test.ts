/**
 * Relaunch on a tablet in Booth mode (services/outputs.ts; design/15 "Launching screens"): Launch there opens one
 * screen, the audience's. Relaunch under Stage opens the stage, and neither closes the other.
 */
import type { Output } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as confirm from '../src/components/Confirm.tsx';
import { useCapabilities } from '../src/lib/capabilities.ts';
import { installOutputWindows, type OutputWindows } from '../src/services/outputs.ts';
import { useLibrary } from '../src/state/library.ts';
import { useLive } from '../src/state/live.ts';
import { useToasts } from '../src/state/toasts.ts';

const output = (id: string, name: string, kind: Output['kind'], hostIndex: number): Output => ({
  id,
  name,
  kind,
  hostIndex,
  lookId: 'look-main',
  enabled: true,
  audioMaster: false,
  token: `tok-${id}`,
});
const MAIN = output('main', 'Main', 'output', 1);
const STAGE = output('stage', 'Stage', 'stage', 2);

describe('Relaunch on a tablet in Booth mode', () => {
  const library = useLibrary.getState();
  const caps = useCapabilities.getState();
  const live = useLive.getState();
  let ow: OutputWindows;
  let open: ReturnType<typeof vi.fn>;
  let windows: Record<string, { closed: boolean; close: ReturnType<typeof vi.fn> }>;

  beforeEach(() => {
    windows = {};
    open = vi.fn((href: string, name: string) => {
      const w = { closed: false, close: vi.fn(), focus: vi.fn(), location: { href } };
      windows[name] = w;
      return w;
    });
    vi.stubGlobal('window', { open, screen: { width: 1180, height: 820 } });
    vi.stubGlobal('location', new URL('http://127.0.0.1:8090/'));
    useCapabilities.setState({
      caps: { ...caps.caps, windowManagement: false, hid: false },
      boothOptIn: true,
    });
    useLibrary.setState({
      loaded: true,
      attempted: true,
      source: 'hub',
      data: { ...library.data, settings: { ...library.data.settings, outputs: [STAGE, MAIN] } },
    });
    ow = installOutputWindows({
      role: 'operate',
      hooks: {},
      core: { attachBroadcast: vi.fn(), attachWindow: vi.fn(), detachWindow: vi.fn(), setLaunched: vi.fn() },
    } as never);
  });
  afterEach(() => {
    ow.dispose();
    useLibrary.setState(library, true);
    useCapabilities.setState(caps, true);
    useLive.setState(live, true);
    useToasts.setState({ list: [] });
    vi.unstubAllGlobals();
  });
  const opened = () => open.mock.calls.map((c) => c[1]);

  it('under Stage it opens the stage and leaves the audience as it is', async () => {
    await ow.launch();
    expect(opened()).toEqual(['ordo-out-main']);
    await ow.relaunchStage(STAGE);
    expect(opened()).toEqual(['ordo-out-main', 'ordo-out-stage']);
    expect(windows['ordo-out-main']!.close).not.toHaveBeenCalled();
    // Once more: the stage is loaded again.
    const first = windows['ordo-out-stage']!;
    await ow.relaunchStage(STAGE);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(opened()).toHaveLength(3);
  });

  it('of the audience leaves a stage that is open here', async () => {
    await ow.launch();
    await ow.relaunchStage(STAGE);
    const main = windows['ordo-out-main']!;
    await ow.relaunch();
    expect(main.close).toHaveBeenCalledTimes(1);
    expect(windows['ordo-out-stage']!.close).not.toHaveBeenCalled();
    expect(opened().at(-1)).toBe('ordo-out-main');
  });

  it('asks before it takes a stage from another computer', async () => {
    useLive.setState({ hubConnected: true, health: { stage: { connected: true } } as never });
    const ask = vi.spyOn(confirm, 'confirmDialog').mockResolvedValueOnce(false);
    await ow.relaunchStage(STAGE);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    ask.mockRestore();
  });
});
