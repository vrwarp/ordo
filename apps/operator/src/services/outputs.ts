import { apiRoom, appEnv, LocalWindowTracker, originOf, roleUrl } from '@ordo/client';
import type { Output } from '@ordo/domain';
import { create } from 'zustand';
import { capabilities, isSingleScreenBooth } from '../lib/capabilities.ts';
import {
  type Placement,
  placementUpdates,
  planLaunch,
  type ScreenInfo,
  simulatedWindowFeatures,
  toScreenRef,
  windowFeatures,
  windowName,
} from '../lib/screens.ts';
import { choiceDialog, confirmDialog } from '../components/Confirm.tsx';
import { saveSettings, settings, useLibrary } from '../state/library.ts';
import { noteSavedScreens, useLive } from '../state/live.ts';
import { toast } from '../state/toasts.ts';
import type { Controller } from './controller.ts';
import { log } from './log.ts';
import { launchedEarlier, markLaunched } from '../state/launched.ts';
import { missingHandles } from './reacquire.ts';

type ScreenDetailed = ScreenInfo & { availLeft?: number; availTop?: number };
type WindowWithScreens = Window & {
  getScreenDetails?: () => Promise<{ screens: ScreenDetailed[] }>;
};

/** The single audience output a single-screen Booth (e.g. iPad) launches: the first enabled non-stage output. */
export function primaryAudienceOutput(outputs: readonly Output[]): Output | undefined {
  return outputs.find((o) => o.enabled && o.kind !== 'stage');
}

const SIMULATED_KEY = 'ordo.simulatedWindows';
function readSimulated(): boolean {
  try {
    return localStorage.getItem(SIMULATED_KEY) === '1';
  } catch {
    return false;
  }
}

export type LaunchStore = {
  /** Outputs that opened on the primary screen because their saved screen was not found. */
  unmatched: Placement[];
  /** The displays of this computer, as last found (only this one without the browser's permission). */
  screens: ScreenInfo[];
  open: Record<string, boolean>;
  busy: boolean;
  permission?: 'granted' | 'denied' | 'unsupported';
  simulated: boolean;
  setSimulated: (sim: boolean) => void;
  /** Dismissible guidance banner shown after launching an audience tab on a manual-window browser. */
  manualBanner: boolean;
  dismissManualBanner: () => void;
};

export const useLaunch = create<LaunchStore>((set) => ({
  unmatched: [],
  screens: [],
  open: {},
  busy: false,
  simulated: readSimulated(),
  setSimulated: (sim: boolean) => {
    try {
      localStorage.setItem(SIMULATED_KEY, sim ? '1' : '0');
    } catch {
      /* ignore */
    }
    set({ simulated: sim });
  },
  manualBanner: false,
  dismissManualBanner: () => set({ manualBanner: false }),
}));

/** The Ordo desktop app (apps/shell): its full-screen windows have no title bar. */
const inDesktopApp = (): boolean =>
  typeof navigator !== 'undefined' && /\bElectron\//.test(navigator.userAgent ?? '');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What Launch says when pressed before the library (and so the screens) has loaded. */
export const LAUNCH_LOADING_TEXT =
  'The library is still loading, so ordo does not know the screens yet. Press Launch again in a moment.';
/**
 * What it says when the library could not be loaded at all: the hub did not answer and this computer has no
 * saved copy. The library loads again when the hub connects (core/engine.ts, on welcome).
 */
export const LAUNCH_UNLOADED_TEXT =
  'Can’t load the library: ordo didn’t respond, and this computer has no saved copy, so the screens aren’t known. Press Launch again once ordo is connected.';
export const LAUNCH_ALL_OFF_TEXT = 'Every screen is turned off. Turn one on in Settings → Screens.';

/** Whether an address shows the same output page (the page itself may add to its query, as the lectern view does). */
function samePage(at: string, url: string): boolean {
  try {
    const a = new URL(at);
    const b = new URL(url);
    const same = (k: string) => a.searchParams.get(k) === b.searchParams.get(k);
    return (
      a.origin === b.origin && a.pathname === b.pathname && same('output') && same('token') && same('out')
    );
  } catch {
    return false;
  }
}

/** Opens, tracks and relaunches the screens' windows (design/15, Launching screens). */
export class OutputWindows {
  private windows = new Map<string, Window>();
  /** The address each window was opened with; none for one taken back by its name. */
  private urls = new Map<string, string>();
  private watch?: ReturnType<typeof setInterval>;
  private here?: boolean;
  /** Full screen on the only display was chosen: not asked again until the page is opened again. */
  private coverOk = false;
  readonly probeTracker: LocalWindowTracker;

  private ctl: Controller;
  constructor(ctl: Controller) {
    this.ctl = ctl;
    this.probeTracker = new LocalWindowTracker();
    this.watch = setInterval(() => {
      if (useLive.getState().waiting && this.canProbe) void this.probeLocal();
      this.refreshOpen();
    }, 2000);
    this.ensureBroadcastRelays();
  }

  async probeLocal(ids?: string[], timeoutMs = 40): Promise<Set<string>> {
    return this.probeTracker.probe(ids, timeoutMs);
  }

  isConfirmedLocal(outputId: string): boolean {
    return this.probeTracker.isConfirmedLocal(outputId);
  }

  /**
   * Whether the BroadcastChannel probe can confirm that a window runs in this browser. Not in domain mode
   * (op./outN./stage. hosts, the venue setup): a channel never crosses origins, so windows are re-acquired
   * by name on what is known instead (`knownIds`).
   */
  get canProbe(): boolean {
    return this.probeTracker.available;
  }

  /** Enabled outputs without a handle that are known to have a window: launched from this browser session, or connected to the hub. */
  knownIds(): Set<string> {
    const launched = launchedEarlier();
    const health = useLive.getState().health;
    return new Set(
      this.missing()
        .filter((o) => launched || !!health[o.id]?.connected)
        .map((o) => o.id),
    );
  }

  ensureBroadcastRelays(): void {
    if (typeof BroadcastChannel === 'undefined' || appEnv().domain) return;
    for (const o of settings().outputs) {
      if (o.enabled && o.token) {
        const url = this.urlFor(o);
        const origin = url ? originOf(url) : location.origin;
        this.ctl.core.attachBroadcast(o.id, origin);
      }
    }
  }

  dispose(): void {
    clearInterval(this.watch);
    this.probeTracker.dispose();
  }

  urlFor(o: Output): string | null {
    if (!o.token) return null;
    return roleUrl(o.kind === 'stage' ? 'stage' : 'output', {
      domain: appEnv().domain,
      hostIndex: o.hostIndex,
      outputId: o.id,
      token: o.token,
      room: apiRoom(),
    });
  }

  async screens(): Promise<ScreenInfo[]> {
    const w = window as WindowWithScreens;
    if (typeof w.getScreenDetails === 'function') {
      try {
        // A pending permission prompt never resolves on its own. Give up after 4 s (still inside the
        // click's transient activation, so window.open keeps working) and place on this screen;
        // once the prompt is answered, the next Launch uses every screen.
        const d = await Promise.race([
          w.getScreenDetails(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('permission prompt pending')), 4000),
          ),
        ]);
        const screens = d.screens.map((s) => ({
          label: s.label,
          left: s.left ?? s.availLeft ?? 0,
          top: s.top ?? s.availTop ?? 0,
          width: s.width,
          height: s.height,
          isPrimary: s.isPrimary,
        }));
        useLaunch.setState({ permission: 'granted', screens });
        return screens;
      } catch (e) {
        log('warn', `getScreenDetails: ${String(e)}`);
        useLaunch.setState({ permission: 'denied' });
      }
    } else useLaunch.setState({ permission: 'unsupported' });
    const s = window.screen as Screen & { availLeft?: number; availTop?: number };
    return [
      {
        label: 'This screen',
        left: s.availLeft ?? 0,
        top: s.availTop ?? 0,
        width: s.width,
        height: s.height,
        isPrimary: true,
      },
    ];
  }

  /**
   * Launch: open every enabled output that has no window yet, on its remembered display. A window that is
   * open and shows its page is only brought to the front, so pressing Launch again never blacks a screen
   * (Relaunch is what loads them again). Must run inside a user gesture.
   */
  async launch(): Promise<void> {
    await this.openAll(true);
  }

  /**
   * After a reload of this tab during a service: take the windows this browser session opened back by name,
   * so Launch leaves them as they are.
   */
  private async takeBack(): Promise<void> {
    if (!launchedEarlier()) return;
    const { ids } = missingHandles();
    if (!ids.length) return;
    await sleep(0); // off the click's own dispatch, as in relaunch()
    const found = this.canProbe ? await this.probeLocal(ids, 40) : new Set(ids);
    // The blank window a name without a window opened closes first, or it would take the new page with it.
    if (this.reacquire(found) < found.size) await sleep(100);
  }

  /** Opening a screen here closes the window that shows it elsewhere: asked first, by name. */
  private async mayTakeOver(outputs: readonly Output[]): Promise<boolean> {
    const { hubConnected, health } = useLive.getState();
    if (!hubConnected) return true;
    const there = outputs.filter(
      (o) => o.enabled && health[o.id]?.connected && (this.windows.get(o.id)?.closed ?? true),
    );
    if (!there.length) return true;
    const one = there.length === 1;
    return confirmDialog(
      one ? 'Open this screen here instead?' : 'Open these screens here instead?',
      `${there.map((o) => o.name).join(', ')} ${one ? 'is' : 'are'} open in another tab or on another computer. Launch opens ${one ? 'it' : 'them'} here and closes ${one ? 'it' : 'them'} there.`,
      'Open here',
      true,
    );
  }

  /**
   * In the desktop app on a computer with one display, full-screen windows lie over Booth: asked first, with small
   * windows as the way to try things. Answers false when nothing is to be opened.
   */
  async mayCover(outputs: readonly Output[], keep = true): Promise<boolean> {
    if (!inDesktopApp() || this.coverOk || useLaunch.getState().simulated) return true;
    if (!outputs.some((o) => o.enabled && !(keep && this.isOpen(o.id)))) return true;
    const screens = await this.screens();
    if (useLaunch.getState().permission !== 'granted' || screens.length !== 1) return true;
    const how = await choiceDialog<'cancel' | 'full' | 'small'>({
      title: 'This computer has one display',
      text: 'Full-screen windows would cover Booth. Small windows leave it in view.\n\nTo get out of a full-screen window, press Escape, then close it. You can change small windows later in Setup.',
      cancelValue: 'cancel',
      choices: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'full', label: 'Full screen' },
        { value: 'small', label: 'Small windows', tone: 'primary', autoFocus: true },
      ],
    });
    if (how === 'small') useLaunch.getState().setSimulated(true);
    if (how === 'full') this.coverOk = true;
    return how !== 'cancel';
  }

  private currentScreenInfo(): ScreenInfo {
    const s = window.screen as Screen & { availLeft?: number; availTop?: number };
    return {
      label: 'This screen',
      left: s.availLeft ?? 0,
      top: s.availTop ?? 0,
      width: s.width,
      height: s.height,
      isPrimary: true,
    };
  }

  private async openAll(keep: boolean): Promise<void> {
    const isSim = useLaunch.getState().simulated;
    // An edit-profile device (an iPad) has no screens to put outputs on, unless simulating windows.
    if (this.ctl.role !== 'operate' && !isSim) return;
    if (useLaunch.getState().busy) return;
    useLaunch.setState({ busy: true });
    try {
      this.ensureBroadcastRelays();
      const outputs = settings().outputs;
      if (!outputs.length) {
        // Before the library has come (from the cache or the hub) the outputs are not known yet: say so, not
        // that none are configured (a Launch pressed as the live view appears, seen on a loaded machine). Once
        // the core has tried both and has neither, say that, not that it is still loading.
        const lib = useLibrary.getState();
        if (lib.loaded) toast('No screens yet. Add one in Settings → Screens.', 'warn');
        else if (lib.attempted) toast(LAUNCH_UNLOADED_TEXT, 'warn');
        else toast(LAUNCH_LOADING_TEXT, 'info');
        return;
      }
      const singleScreen = isSingleScreenBooth(capabilities()) && !isSim;
      if (singleScreen) {
        const primary = primaryAudienceOutput(outputs);
        if (!primary) {
          toast(LAUNCH_ALL_OFF_TEXT, 'warn');
          return;
        }
        // Keep window.open synchronous inside the click gesture (Safari's pop-up blocker rejects async delays).
        // If another computer holds the screen, confirmDialog's click provides a fresh user gesture.
        if (keep && !(await this.mayTakeOver([primary]))) return;
        const here = this.currentScreenInfo();
        let opened = 0;
        let kept = 0;
        if (keep && this.focusOpen(primary)) kept = 1;
        else if (this.openOne(primary, here, 0, true)) opened = 1;
        useLaunch.setState({
          unmatched: [],
          screens: [here],
          permission: 'unsupported',
          ...(opened ? { manualBanner: true } : {}),
        });
        log('info', `single-screen launch: ${opened} opened, ${kept} already open (${primary.name})`);
        if (opened || kept) markLaunched(true);
        if (kept === 1) toast('The screen is already open.', 'info');
        return;
      }
      if (keep) await this.takeBack();
      if (keep && !(await this.mayTakeOver(outputs))) return;
      if (keep && !(await this.mayCover(outputs))) return;
      const screens = await this.screens();
      const plan = planLaunch(outputs, screens);
      if (!plan.length) {
        toast(LAUNCH_ALL_OFF_TEXT, 'warn');
        return;
      }
      let opened = 0;
      let kept = 0;
      plan.forEach((p, i) => {
        if (this.focusOpen(p.output)) kept++;
        else if (this.openOne(p.output, p.screen, i)) opened++;
      });
      const updates = placementUpdates(plan);
      if (updates.length) {
        const byId = new Map(updates.map((o) => [o.id, o]));
        await saveSettings(
          'outputs',
          settings().outputs.map((o) => byId.get(o.id) ?? o),
        ).catch((e) => log('warn', `saving placements: ${String(e)}`));
      }
      const unmatched = plan.filter((p) => !p.matched);
      useLaunch.setState({ unmatched, screens });
      log('info', `launched ${opened} windows, ${kept} already open (${unmatched.length} need placement)`);
      if (opened || kept) markLaunched(true);
      if (opened && !useLaunch.getState().simulated)
        toast('If a screen is not full screen, click it once.', 'info', 5000);
      else if (kept === plan.length)
        toast(kept === 1 ? 'The screen is already open.' : 'Every screen is already open.', 'info');
    } finally {
      useLaunch.setState({ busy: false });
      this.refreshOpen();
    }
  }

  /**
   * Close every window, wait 500 ms, reopen (prd/02 "Relaunch screens"). Windows this page did not open
   * (an earlier tab's) are first re-acquired by name so they can be closed; when that fails the user is
   * told, and opening by name still navigates the existing window of that name.
   */
  async relaunch(): Promise<void> {
    if (useLaunch.getState().busy) return;
    if (isSingleScreenBooth(capabilities()) && !useLaunch.getState().simulated) {
      // Launch opens the audience only, so only that one closes: a stage opened here stays.
      const primary = primaryAudienceOutput(settings().outputs);
      if (primary) this.closeOne(primary.id);
      await this.openAll(false);
      return;
    }
    // Before anything closes: Cancel leaves the screens as they are.
    if (!(await this.mayCover(settings().outputs, false))) return;
    // Off the click's own dispatch: opening and closing probe windows (reacquire) inside the input event
    // can leave Chromium's input pipeline waiting (an automated click never completes). Still within the
    // gesture's transient activation, so window.open keeps working.
    await sleep(0);
    const before = this.missing();
    if (before.length) {
      const found = this.canProbe
        ? await this.probeLocal(
            before.map((o) => o.id),
            40,
          )
        : this.knownIds();
      const n = this.reacquire(found);
      // Only windows known to exist somewhere are worth a word: the hub sees them, or this tab opened them.
      const health = useLive.getState().health;
      const still = this.missing().filter((o) => found.has(o.id) || !!health[o.id]?.connected);
      log('info', `relaunch: re-acquired ${n} of ${before.length} windows without a handle`);
      if (still.length)
        toast(
          `${still.length} screen${still.length === 1 ? '' : 's'} could not be reached from this tab (${still.map((o) => o.name).join(', ')}): opened by another tab or another computer. Opening new windows; the old ones close themselves once the new ones connect to the hub.`,
          'warn',
          12_000,
        );
    }
    this.closeAll();
    await sleep(500);
    await this.openAll(false);
  }

  /**
   * Relaunch under Stage on a device that opens one screen (a tablet in Booth mode): Launch there is the audience's
   * alone, so the stage is opened by itself, as Setup's Open does.
   */
  async relaunchStage(o: Output): Promise<void> {
    if (!(await this.mayTakeOver([o]))) return;
    this.closeOne(o.id);
    if (this.openOne(o, this.currentScreenInfo(), 0, true)) markLaunched(true);
  }

  /** Enabled outputs this page holds no WindowProxy for. */
  missing(): Output[] {
    if (isSingleScreenBooth(capabilities()) && !useLaunch.getState().simulated) {
      const primary = primaryAudienceOutput(settings().outputs);
      return primary?.token && !this.windows.has(primary.id) ? [primary] : [];
    }
    return settings().outputs.filter((o) => o.enabled && !!o.token && !this.windows.has(o.id));
  }

  /** Bring an output's window to the front when it is open and shows its page; null when it has to be loaded. */
  private focusOpen(o: Output): Window | null {
    const w = this.windows.get(o.id);
    const url = this.urlFor(o);
    if (!w || w.closed || !url) return null;
    let at = this.urls.get(o.id);
    try {
      at = w.location.href;
    } catch {
      // Another origin (domain mode): the address it was opened with has to do. On this origin a page that
      // cannot be read is the browser's own error page.
      if (!appEnv().domain) return null;
    }
    if (at && !samePage(at, url)) return null;
    w.focus();
    return w;
  }

  /** Open one output's window, or bring it to the front when it is open already. */
  openOne(o: Output, screen: ScreenInfo, index = 0, manualTab = false): Window | null {
    const held = this.focusOpen(o);
    if (held) return held;
    this.ensureBroadcastRelays();
    const url = this.urlFor(o);
    if (!url) {
      toast(`${o.name} has no link. Reset its link in Settings → Screens.`, 'error');
      return null;
    }
    const isSim = useLaunch.getState().simulated;
    const feats = manualTab
      ? undefined
      : isSim
        ? simulatedWindowFeatures(index, screen)
        : windowFeatures(screen);
    const w = feats ? window.open(url, windowName(o.id), feats) : window.open(url, windowName(o.id));
    if (!w) {
      toast(`The browser blocked the window for ${o.name}. Allow pop-ups for this site.`, 'error', 10000);
      return null;
    }
    this.windows.set(o.id, w);
    this.urls.set(o.id, url);
    this.ctl.core.attachWindow(o.id, w, originOf(url));
    try {
      w.focus();
      if (!isSim && !manualTab) {
        w.document?.documentElement?.requestFullscreen?.({ navigationUI: 'hide' })?.catch(() => undefined);
        w.addEventListener('load', () => {
          try {
            w.document?.documentElement
              ?.requestFullscreen?.({ navigationUI: 'hide' })
              ?.catch(() => undefined);
          } catch {
            /* ignore */
          }
        });
      }
    } catch {
      /* cross-origin or restricted */
    }
    this.refreshOpen();
    return w;
  }

  /** Re-place one output (placement dialog) and remember its screen. */
  async place(o: Output, screen: ScreenInfo): Promise<void> {
    this.closeOne(o.id);
    await sleep(300);
    this.openOne(o, screen);
    const ref = toScreenRef(screen);
    await saveSettings(
      'outputs',
      settings().outputs.map((x) => (x.id === o.id ? { ...x, screen: ref } : x)),
    );
    useLaunch.setState((s) => ({ unmatched: s.unmatched.filter((p) => p.output.id !== o.id) }));
    this.refreshOpen();
  }

  /**
   * Reopen one output after a token rotation. Without a handle (the page was reloaded since Launch) it
   * still opens by name when a window of that output is known to exist, so the old window does not
   * keep the revoked token and freeze (item 29).
   */
  async reopen(o: Output): Promise<void> {
    const had = this.windows.has(o.id);
    if (!had) {
      const h = useLive.getState().health[o.id];
      const found = this.canProbe ? await this.probeLocal([o.id], 40) : new Set<string>();
      const isLocal = found.has(o.id);
      const exists = !!h?.connected || launchedEarlier() || isLocal;
      if (!exists) return;
      // Without a probe (domain mode) a window known to exist is looked up by its name all the same.
      if (isLocal || !this.canProbe) this.reacquire(new Set([o.id]));
      if (!this.windows.has(o.id)) log('warn', `reopen ${o.name}: no window handle; opening by name`);
    }
    const screens = await this.screens();
    const plan = planLaunch([{ ...o, enabled: true }], screens)[0];
    this.closeOne(o.id);
    await sleep(500);
    if (plan) this.openOne(o, plan.screen);
  }

  closeOne(id: string): void {
    const w = this.windows.get(id);
    try {
      w?.close();
    } catch {
      /* gone */
    }
    this.windows.delete(id);
    this.urls.delete(id);
    this.ctl.core.detachWindow(id);
  }

  closeAll(): void {
    for (const id of [...this.windows.keys()]) this.closeOne(id);
    markLaunched(false);
    // Windows opened by a previous operator page are reachable by name only through window.open.
    this.refreshOpen();
  }

  /**
   * After an operator reload the WindowProxy handles are gone. Opening the stable window name with an
   * empty URL returns an existing output window without navigating it; a fresh blank window is closed.
   * To prevent blank windows and focus loss, window.open is only called for windows confirmed to be
   * running in this browser by the BroadcastChannel probe (path mode), or, where no probe can see them
   * (domain mode, the venue), for those `onlyIds` names, by default the ones known to exist (`knownIds`).
   */
  reacquire(onlyIds?: Set<string>): number {
    let n = 0;
    const confirmed = onlyIds ?? (this.canProbe ? this.probeTracker.confirmedLocalIds() : this.knownIds());
    if (!confirmed.size) return 0;
    for (const o of settings().outputs) {
      if (!o.enabled || this.windows.has(o.id) || !confirmed.has(o.id)) continue;
      const url = this.urlFor(o);
      if (!url) continue;
      let w: Window | null = null;
      try {
        w = window.open('', windowName(o.id));
      } catch {
        w = null;
      }
      if (!w) continue;
      let blank = false;
      try {
        blank = w.location.href === 'about:blank';
      } catch {
        blank = false; // cross-origin: an existing output window
      }
      if (blank) {
        // Closed after this task, not inside the open: closing a popup synchronously right after creating it
        // can leave the renderer waiting on the browser process (the page then hangs).
        setTimeout(() => w.close(), 0);
        continue;
      }
      this.windows.set(o.id, w);
      this.urls.delete(o.id);
      this.ctl.core.attachWindow(o.id, w, originOf(url));
      n++;
    }
    this.refreshOpen();
    return n;
  }

  isOpen(id: string): boolean {
    const w = this.windows.get(id);
    return !!w && !w.closed;
  }

  private refreshOpen(): void {
    const open: Record<string, boolean> = {};
    for (const [id, w] of this.windows) open[id] = !w.closed;
    const prev = useLaunch.getState().open;
    const same =
      Object.keys(open).length === Object.keys(prev).length &&
      Object.entries(open).every(([k, v]) => prev[k] === v);
    if (!same) useLaunch.setState({ open });
    // Whether this computer has the room's screens: the core asks when the hub is gone (design/39 §8).
    const here =
      launchedEarlier() ||
      Object.values(open).some(Boolean) ||
      settings().outputs.some((o) => this.isConfirmedLocal(o.id));
    if (here !== this.here) {
      this.here = here;
      this.ctl.core.setLaunched(here);
    }
  }
}

let current: OutputWindows | undefined;
export function outputWindows(): OutputWindows | undefined {
  return current;
}
export function installOutputWindows(ctl: Controller): OutputWindows {
  current?.dispose();
  current = new OutputWindows(ctl);
  // The windows here say in their health that this browser has their page, so they open without the hub.
  const own = current;
  useLive.subscribe((s, was) => {
    if (s.health === was.health || own !== current) return;
    const saved = Object.values(s.health).filter((h) => h.connected && h.saved && own.isOpen(h.outputId));
    if (saved.length) noteSavedScreens(saved.map((h) => h.outputId));
  });
  ctl.hooks.launch = () => void current?.launch();
  ctl.hooks.relaunch = () => void current?.relaunch();
  ctl.hooks.relaunchStage = (o) => void current?.relaunchStage(o);
  return current;
}
