/**
 * "Show logo" before a logo is chosen (services/controller.ts `dispatch`; prd/02 keys): the screens would not change
 * while Booth said that the logo is up. So nothing is sent, and it says where to choose one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoreToMain, MainToCore } from '../src/core/protocol.ts';
import { Controller, NO_LOGO_TEXT } from '../src/services/controller.ts';
import { useLibrary } from '../src/state/library.ts';
import { useLive } from '../src/state/live.ts';
import { useToasts } from '../src/state/toasts.ts';

class FakeWorker extends EventTarget {
  posted: MainToCore[] = [];
  postMessage(m: MainToCore): void {
    this.posted.push(m);
  }
  terminate(): void {}
}

describe('Show logo', () => {
  const library = useLibrary.getState();
  const live = useLive.getState();
  let worker: FakeWorker;
  let ctl: Controller;
  const sent = () => worker.posted.filter((m) => m.t === 'action').length;
  const now = (o: { mode?: 'live' | 'idle'; shown?: boolean; chosen?: string }) => {
    const { data } = library;
    useLibrary.setState({
      loaded: true,
      data: {
        ...data,
        settings: { ...data.settings, general: { ...data.settings.general, logoMediaId: o.chosen } },
      },
    });
    useLive.setState({
      state: {
        ...live.state,
        mode: o.mode ?? 'live',
        props: { ...live.state.props, logo: o.shown ?? false },
      },
    });
  };
  beforeEach(() => {
    worker = new FakeWorker();
    ctl = new Controller('operate', () => worker as unknown as Worker);
    worker.dispatchEvent(
      new MessageEvent('message', { data: { t: 'ready', generation: 0 } satisfies Partial<CoreToMain> }),
    );
  });
  afterEach(() => {
    ctl.stop();
    useLibrary.setState(library, true);
    useLive.setState(live, true);
    useToasts.setState({ list: [] });
    vi.restoreAllMocks();
  });

  it('with none chosen says so, offers Settings, and sends nothing', () => {
    now({});
    ctl.dispatch({ id: 'logo' }, 'keyboard');
    expect(sent()).toBe(0);
    expect(useToasts.getState().list).toMatchObject([
      { text: NO_LOGO_TEXT, act: { label: 'Choose a logo' } },
    ]);
  });

  it('goes on as before with a logo chosen, to take it down, and with no service', () => {
    now({ chosen: 'media-1' });
    ctl.dispatch({ id: 'logo' });
    now({ shown: true });
    ctl.dispatch({ id: 'logo' });
    now({ mode: 'idle' });
    ctl.dispatch({ id: 'logo' });
    expect(sent()).toBe(3);
    expect(useToasts.getState().list).toEqual([]);
  });
});
