import { create } from 'zustand';

/**
 * What this browser can do, detected once (design/15 "iPad editing"). Running a live service needs the
 * venue PC's Chromium: the Window Management API (outputs on their screens), fullscreen popups, WebHID
 * (Stream Deck). A browser without all of those (iPadOS Safari, a phone) gets the edit profile: the
 * library, playlists, the editor and the look previews, never the live view, output windows or keys.
 * Gated by capability and input type, never by the user agent.
 */
export type Capabilities = {
  hid: boolean;
  midi: boolean;
  windowManagement: boolean;
  sinkId: boolean;
  opfs: boolean;
  webgpu: boolean;
  /** The primary pointer is coarse and there is no hover (a finger, not a mouse). */
  coarsePointer: boolean;
  /** Installed to the home screen (display-mode standalone, or iOS `navigator.standalone`). */
  standalone: boolean;
  /**
   * The primary pointer is a finger and the screen is a phone's (smallScreen). `hover` is not asked: some Android
   * phones say they have it.
   */
  phoneTouch: boolean;
};

export type Profile = 'full' | 'edit';

/** The globals detection reads; tests feed fakes. */
export type CapabilityEnv = {
  navigator?: unknown;
  window?: unknown;
  matchMedia?: (query: string) => { matches: boolean };
  mediaElementProto?: unknown;
  screen?: ScreenSize | null;
};

/** A screen's size in CSS px (`window.screen`); tests feed plain objects. */
export type ScreenSize = { readonly width: number; readonly height: number };

/** The screen's shorter side is under 600 CSS px. A screen that reports no size is not small. */
export function smallScreen(screen: ScreenSize | undefined | null): boolean {
  if (!screen) return false;
  const w = Number(screen.width);
  const h = Number(screen.height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return false;
  return Math.min(w, h) < 600;
}

function has(obj: unknown, key: string): boolean {
  return !!obj && typeof obj === 'object' && key in (obj as object);
}

function fn(obj: unknown, key: string): boolean {
  return has(obj, key) && typeof (obj as Record<string, unknown>)[key] === 'function';
}

function media(env: CapabilityEnv, q: string): boolean {
  try {
    return !!env.matchMedia?.(q).matches;
  } catch {
    return false;
  }
}

export function detectCapabilities(env: CapabilityEnv): Capabilities {
  const nav = env.navigator;
  const storage = has(nav, 'storage') ? (nav as { storage: unknown }).storage : undefined;
  const coarsePointer = media(env, '(pointer: coarse)') && media(env, '(hover: none)');
  return {
    hid: has(nav, 'hid'),
    midi: fn(nav, 'requestMIDIAccess'),
    windowManagement: fn(env.window, 'getScreenDetails'),
    sinkId: fn(env.mediaElementProto, 'setSinkId'),
    opfs: fn(storage, 'getDirectory'),
    webgpu: has(nav, 'gpu'),
    coarsePointer,
    standalone:
      media(env, '(display-mode: standalone)') ||
      (has(nav, 'standalone') && (nav as { standalone: unknown }).standalone === true),
    phoneTouch: media(env, '(pointer: coarse)') && smallScreen(env.screen),
  };
}

/**
 * The device's profile: `full` natively where outputs can be placed on screens (Window Management) or a
 * Stream Deck can be plugged in (WebHID), both Chromium-only; or when an operator explicitly opts a
 * non-phone, non-standalone browser (e.g. iPadOS Safari, desktop Safari/Firefox) into single-screen Booth
 * mode (`boothOptIn`). `edit` otherwise, when the session role is `edit`, or when forced for testing.
 * The Fullscreen API is deliberately not enough: iPadOS Safari has it, and reports a fine pointer with
 * hover as soon as a trackpad or mouse is attached (a Magic Keyboard), so a rule built on it would turn
 * the worship lead's iPad into an operator without opting in.
 *
 * A phone is always `edit`, whatever its browser offers: a touch-only device with a phone's screen can have these
 * APIs too, and is still no booth computer.
 *
 * An installed Home Screen PWA (`standalone`) without Window Management/WebHID cannot drag a second browser
 * window onto an external display, so `boothOptIn` is ignored there and the UI directs the user to Safari.
 *
 * A forced `edit` always applies; a forced `full` only where the device could be `full` by itself (the
 * forced-profile guard, design/28 §3.1 and §10 item 1): on a phone or a tablet it would give a broken
 * operator, so it is ignored there. The hub's session cap, not this guard, protects a phone's cookie.
 */
export function profileFor(
  caps: Capabilities,
  role: 'operate' | 'edit' | null | undefined,
  forced?: Profile | null,
  boothOptIn = false,
): Profile {
  if (role === 'edit') return 'edit';
  if (forced === 'edit') return 'edit';
  const nativeCapable = (caps.windowManagement || caps.hid) && !caps.phoneTouch;
  const optedIn = boothOptIn && !caps.standalone && !caps.phoneTouch;
  const capable = nativeCapable || optedIn;
  if (forced === 'full') return capable ? 'full' : 'edit';
  return capable ? 'full' : 'edit';
}

/**
 * Whether this browser uses the manual-window presentation flow (open audience tab, drag to its own window
 * on an external display): any non-phone browser without the Window Management API (iPadOS Safari, desktop
 * Safari, Firefox).
 */
export function isManualWindowBrowser(
  caps: Capabilities,
  screen: ScreenSize | undefined | null = typeof window !== 'undefined' ? window.screen : undefined,
): boolean {
  return !caps.windowManagement && !caps.phoneTouch && !smallScreen(screen);
}

/**
 * Whether this device can show the per-device "Use this device as a booth" opt-in (a non-phone browser
 * without native Window Management / WebHID). Stays true in standalone PWA mode so the controls stay
 * visible and direct the user to open the web app in Safari.
 */
export function canOptInBooth(
  caps: Capabilities,
  screen: ScreenSize | undefined | null = typeof window !== 'undefined' ? window.screen : undefined,
): boolean {
  return !(caps.windowManagement || caps.hid) && !caps.phoneTouch && !smallScreen(screen);
}

/** Whether a Booth on this device is an opted-in single-screen manual-window Booth (no Window Management or WebHID). */
export function isSingleScreenBooth(
  caps: Capabilities,
  boothOptIn = useCapabilities.getState().boothOptIn,
): boolean {
  return !caps.windowManagement && !caps.hid && boothOptIn;
}

export const BOOTH_OPT_IN_KEY = 'ordo.boothMode';

export function readBoothOptIn(
  store: Pick<Storage, 'getItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined,
): boolean {
  try {
    return store?.getItem(BOOTH_OPT_IN_KEY) === '1';
  } catch {
    return false;
  }
}

/** `?profile=edit|full` in the URL, or localStorage `ordo.profile` (tests and support only). */
export function forcedProfile(search: string, stored: string | null): Profile | null {
  const q = new URLSearchParams(search).get('profile');
  const v = q ?? stored;
  return v === 'edit' || v === 'full' ? v : null;
}

export function browserEnv(): CapabilityEnv {
  if (typeof window === 'undefined') return {};
  return {
    navigator,
    window,
    matchMedia: typeof window.matchMedia === 'function' ? (q) => window.matchMedia(q) : undefined,
    mediaElementProto: typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype : undefined,
    screen: window.screen,
  };
}

function readForced(): Profile | null {
  if (typeof location === 'undefined') return null;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem('ordo.profile');
  } catch {
    /* storage unavailable */
  }
  return forcedProfile(location.search, stored);
}

type CapState = { caps: Capabilities; forced: Profile | null; boothOptIn: boolean };

/** Detected once at startup; the store exists so views re-render the same way as other read models. */
export const useCapabilities = create<CapState>(() => ({
  caps: detectCapabilities(browserEnv()),
  forced: readForced(),
  boothOptIn: readBoothOptIn(),
}));

export function capabilities(): Capabilities {
  return useCapabilities.getState().caps;
}

/** Turn per-device Booth mode on or off (ignored in standalone PWA mode, where the UI directs to Safari). */
export function setBoothOptIn(on: boolean): boolean {
  const { caps } = useCapabilities.getState();
  if (on && (caps.standalone || !canOptInBooth(caps))) return false;
  try {
    if (on) localStorage.setItem(BOOTH_OPT_IN_KEY, '1');
    else localStorage.removeItem(BOOTH_OPT_IN_KEY);
  } catch {
    /* storage unavailable */
  }
  useCapabilities.setState({ boothOptIn: on });
  return true;
}

/** The profile for a role on this device (non-reactive). */
export function deviceProfile(role: 'operate' | 'edit' | null | undefined): Profile {
  const s = useCapabilities.getState();
  return profileFor(s.caps, role, s.forced, s.boothOptIn);
}

/** Hook form of deviceProfile. */
export function useProfile(role: 'operate' | 'edit' | null | undefined): Profile {
  const caps = useCapabilities((s) => s.caps);
  const forced = useCapabilities((s) => s.forced);
  const boothOptIn = useCapabilities((s) => s.boothOptIn);
  return profileFor(caps, role, forced, boothOptIn);
}

export function useSingleScreenBooth(): boolean {
  return useCapabilities((s) => isSingleScreenBooth(s.caps, s.boothOptIn));
}

export function useManualWindowBrowser(): boolean {
  return useCapabilities((s) => isManualWindowBrowser(s.caps));
}

if (typeof window !== 'undefined') {
  const w = window as unknown as { __ordo?: Record<string, unknown> };
  w.__ordo = {
    ...(w.__ordo ?? {}),
    get capabilities() {
      const s = useCapabilities.getState();
      return {
        ...s.caps,
        boothOptIn: s.boothOptIn,
        deviceProfile: profileFor(s.caps, 'operate', s.forced, s.boothOptIn),
      };
    },
    get persistence() {
      return lastPersistRequest;
    },
  };
}

const PERSIST_KEY = 'ordo.persistRequested';

/** The last request for persistent storage this page made (diagnostics; `__ordo.persistence`). */
export let lastPersistRequest: { at: number; granted: boolean } | undefined;

/**
 * Ask once per device for persistent storage (Safari may grant it to an installed web app, which keeps
 * the library copy from the 7-day eviction of script-written storage). Resolves to the grant, or
 * undefined when not asked (already asked, or no StorageManager).
 */
export async function requestPersistentStorage(
  nav: { storage?: { persist?: () => Promise<boolean>; persisted?: () => Promise<boolean> } } = navigator,
  store: Pick<Storage, 'getItem' | 'setItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined,
): Promise<boolean | undefined> {
  const persist = nav.storage?.persist;
  if (typeof persist !== 'function') return undefined;
  try {
    if (store?.getItem(PERSIST_KEY)) return undefined;
  } catch {
    /* storage unavailable: ask anyway */
  }
  let granted = false;
  try {
    granted = (await nav.storage?.persisted?.()) || (await persist.call(nav.storage));
  } catch {
    granted = false;
  }
  lastPersistRequest = { at: Date.now(), granted };
  // Remember a grant only: a refusal (a Safari tab refuses without asking) is cheap to retry on the
  // next load, and the same origin may qualify later (installed, or used more).
  if (granted) {
    try {
      store?.setItem(PERSIST_KEY, String(Date.now()));
    } catch {
      /* storage unavailable */
    }
  }
  return granted;
}

// ---- who may make the pictures of heavy slides (the bake service: design/29 section 1.4, design/15) ----

/** The session roles that may make pictures (Q30.c: an operator's or an editor's computer; the venue computer only is `['operate']`). */
export type BakeRole = 'operate' | 'edit';
export const BAKE_ROLES: readonly BakeRole[] = ['operate', 'edit'];

/** A 4K canvas, its copy and a decoded photograph are about 200 MB: a computer that says it has less than this does not make pictures. */
export const BAKE_MIN_MEMORY_GB = 4;

/**
 * This browser is desktop Chromium on a secure page (https or localhost): `navigator.userAgentData` (not mobile),
 * `navigator.hid` or `window.getScreenDetails`. All three are Chromium-only AND secure-context-only, so a page that a
 * laptop opens by a plain http LAN address does not qualify (it also lacks the `ImageDecoder` the screens decode
 * pictures with: the picture must be made with what the screens draw with, Q30.c), and neither does an iPad with a
 * mouse (a fine pointer, but Safari: OQ-LE3 must not be borrowed here), desktop Safari or Firefox. Read from the same
 * environment object as `detectCapabilities`, never from the user-agent string.
 */
export function bakeEngine(env: CapabilityEnv): boolean {
  const nav = env.navigator;
  const data = has(nav, 'userAgentData') ? (nav as { userAgentData: unknown }).userAgentData : undefined;
  const desktopData = !!data && typeof data === 'object' && (data as { mobile?: unknown }).mobile !== true;
  return desktopData || has(nav, 'hid') || fn(env.window, 'getScreenDetails');
}

/** Everything the decision reads: the rest of the file's detection plus the page's layout, its hub and its session. */
export type BakeInput = {
  caps: Capabilities;
  /** `bakeEngine` of this browser. */
  engine: boolean;
  layout: 'compact' | 'regular';
  /** The phone class of this device (`thisIsPhone`). */
  phone: boolean;
  /** The GitHub Pages demo (no hub). */
  demo: boolean;
  /** The hub's answer about pictures (`prerender.state` of `GET /capabilities`); undefined until it answers. */
  hub: 'on' | 'off' | undefined;
  /** `isSecureContext`. */
  secure: boolean;
  /** `OffscreenCanvas` and `Worker` exist. */
  offscreen: boolean;
  worker: boolean;
  /** `navigator.deviceMemory` where the browser says. */
  memoryGb: number | undefined;
  /** The session's role; undefined or null before the page knows it. */
  role: 'operate' | 'edit' | null | undefined;
  /** The support switch that turns pictures off on this computer (read in `bakeWorld.ts`). */
  forcedOff: boolean;
};

/**
 * Whether this computer makes pictures and may read the hub's listing. `ok`: it makes them; `why` otherwise:
 * `off` (the hub's switch is off, or this is the Pages demo: the hub wins whatever the device is), `unsupported`
 * (this device cannot, or `?bake=off`), `unknown` (the hub or the session has not answered yet). `list` is true when
 * this device may READ the listing (a regular layout, not a phone, not the demo, a session, the hub's switch on):
 * an iPad qualifies to read it without ever making one; nothing shows it in this release.
 */
export type BakeVerdict =
  | { ok: true; list: true }
  | { ok: false; why: 'off' | 'unsupported' | 'unknown'; list: boolean };

/**
 * The `deviceCanBake` of the kept-whole line (design/29 W2, O25): false where THIS device makes no pictures (the Pages
 * demo, a phone, or any device `canBake` calls unsupported), so the line says they are made on a computer with Chrome
 * or Edge; true where it makes them; undefined (the default wording) while the gate is unknown or the hub's switch is off.
 */
export function deviceCanBakeOf(v: BakeVerdict, demo: boolean): boolean | undefined {
  if (demo) return false;
  if (v.ok) return true;
  return v.why === 'unsupported' ? false : undefined;
}

export function canBake(input: BakeInput, roles: readonly BakeRole[] = BAKE_ROLES): BakeVerdict {
  if (input.demo) return { ok: false, why: 'off', list: false };
  if (input.hub === 'off') return { ok: false, why: 'off', list: false };
  const list =
    input.hub === 'on' &&
    input.layout === 'regular' &&
    !input.phone &&
    (input.role === 'operate' || input.role === 'edit');
  const unsupported =
    input.forcedOff ||
    !input.engine ||
    input.caps.coarsePointer ||
    input.layout === 'compact' ||
    input.phone ||
    !input.secure ||
    !input.offscreen ||
    !input.worker ||
    (input.memoryGb !== undefined && input.memoryGb < BAKE_MIN_MEMORY_GB) ||
    ((input.role === 'operate' || input.role === 'edit') && !roles.includes(input.role));
  if (unsupported) return { ok: false, why: 'unsupported', list };
  if (input.hub === undefined || (input.role !== 'operate' && input.role !== 'edit'))
    return { ok: false, why: 'unknown', list };
  return { ok: true, list: true };
}
