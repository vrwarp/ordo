/**
 * Browser history layer stack & in-app navigation trail.
 *
 * Modals, bottom sheets, and in-page drill-down views (such as PhoneBoxes, PhoneWords,
 * PhonePhoto, Dialog, PhoneSheet, Band sub-pages) push a lightweight history entry on the
 * current URL so that native/browser Back (Android back gesture, iOS edge swipe, desktop
 * Back button, Playwright `page.goBack()`) closes the topmost layer instead of jumping
 * out of the current screen.
 *
 * Key invariants:
 * - Closing a layer via UI (Close button, Escape, OK, backdrop) pops its history entry
 *   cleanly on the next tick — unless the close was accompanied by a forward navigation
 *   (e.g. clicking a link inside a sheet), in which case we do NOT clobber the new route.
 * - `history.go()` lands later, not at once: a navigation made between the two (a link clicked right after
 *   Save closed its dialog) is put back when the pop lands, or the pop would undo it.
 * - Replacing one layer with another in the same render (e.g. DeckSheet -> Version history)
 *   reuses the history slot via `replaceState` so no dead entry is left behind.
 * - If a stale/orphaned layer entry is later revisited via Back (because the user navigated
 *   forward while a sheet was open), a subsequent Back that doesn't change the URL skips
 *   straight past the duplicate entry so the user never has to press Back twice.
 * - `goBackOr(fallbackHash)` lets in-app Back buttons follow the user's actual history
 *   when they arrived from another screen in this session, falling back to `fallbackHash`
 *   when they landed directly on a deep link or reloaded.
 */

const STATE_KEY = '__ordoLayer';
const NAV_DEPTH_KEY = '__ordoDepth';

interface LayerMarker {
  id: number;
  session: string;
}

interface LayerEntry {
  id: number;
  href: string;
  onBack: () => void;
  popped: boolean;
  /** True when opened while an async UI-close `history.go(-n)` is still in flight. */
  needsPush?: boolean;
}

const sessionId =
  typeof Math !== 'undefined'
    ? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    : 'ssr';

let nextLayerId = 0;
const stack: LayerEntry[] = [];

/**
 * Layer IDs whose React components unmounted via UI close and are waiting for a
 * deferred `history.go(-n)` pop. Kept in push order (oldest first, newest last).
 */
let pendingPopIds: number[] = [];
let pendingPopHref = '';
let pendingPopTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * True while a `history.go(-n)` triggered by `flushPendingPops` is in flight waiting
 * for its async `popstate` event. Any layer pushed during this window defers its
 * `history.pushState` until `popstate` settles so the in-flight pop never closes it.
 */
let popInFlight = false;
let popInFlightTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * The last `history.go(-n)` until it lands, however late (`popInFlight` gives up sooner): the page and the layers it
 * pops, and `to`, the page navigated to meanwhile. The browser counts the pop from the new page's entry or from
 * before it; either way it lands on `href` and takes the new page away, so landing there goes to `to` again.
 */
let poppingLayers: { href: string; ids: number[]; to?: string } | undefined;

/**
 * Last observed history state & href so `popstate` can tell whether we just stepped
 * backward off an orphaned layer entry onto a duplicate URL with no active layer.
 */
let lastHref = '';
let lastLayerId: number | undefined;
let lastWasStaleLayer = false;

/**
 * In-app navigation depth from the entry where this page load started (0 at landing).
 * Incremented on forward hash navigations and tracked via `NAV_DEPTH_KEY` in state
 * when available, so `canGoBack()` accurately reflects whether `history.back()` stays
 * within this app session.
 */
let navDepth = 0;
let prevHash: string | undefined;
let currentHash = '';
let installed = false;

function hasBrowserHistory(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof history !== 'undefined' &&
    typeof history.pushState === 'function' &&
    typeof history.replaceState === 'function' &&
    typeof location !== 'undefined'
  );
}

function readMarker(state: unknown): LayerMarker | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const m = (state as Record<string, unknown>)[STATE_KEY];
  if (
    m &&
    typeof m === 'object' &&
    typeof (m as LayerMarker).id === 'number' &&
    typeof (m as LayerMarker).session === 'string'
  ) {
    return m as LayerMarker;
  }
  return undefined;
}

function readDepth(state: unknown): number | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const d = (state as Record<string, unknown>)[NAV_DEPTH_KEY];
  return typeof d === 'number' ? d : undefined;
}

function baseState(): Record<string, unknown> {
  const s = history.state;
  return s && typeof s === 'object' ? { ...(s as Record<string, unknown>) } : {};
}

function syncSnapshot(): void {
  if (!hasBrowserHistory()) return;
  const marker = readMarker(history.state);
  lastHref = location.href;
  lastLayerId = marker?.session === sessionId ? marker.id : undefined;
  lastWasStaleLayer = lastLayerId !== undefined && !stack.some((l) => l.id === lastLayerId);
}

function flushDeferredPushes(): void {
  if (!hasBrowserHistory()) return;
  for (const layer of stack) {
    if (!layer.needsPush) continue;
    layer.needsPush = false;
    layer.href = location.href;
    try {
      const next = {
        ...baseState(),
        [STATE_KEY]: { id: layer.id, session: sessionId } satisfies LayerMarker,
      };
      history.pushState(next, '', layer.href);
    } catch {
      // Ignore in restricted environments.
    }
  }
  syncSnapshot();
}

function clearPopInFlight(): void {
  popInFlight = false;
  if (popInFlightTimer !== undefined) {
    clearTimeout(popInFlightTimer);
    popInFlightTimer = undefined;
  }
}

/** Returns true for a new forward navigation, false for a step to an entry that was there already. */
function recordHashTransition(state: unknown): boolean {
  const nextHash = location.hash;
  const depthInState = readDepth(state);
  const forward = depthInState === undefined && nextHash !== currentHash;
  if (depthInState !== undefined) {
    navDepth = depthInState;
  } else if (forward) {
    // Forward fragment navigation (`<a href="#/...">` or `location.hash = ...`):
    // browsers fire `popstate` (with null state) before `hashchange`, so treat any
    // unstamped hash change as a new forward entry and stamp its depth.
    navDepth += 1;
    if (poppingLayers) poppingLayers.to = location.href;
    try {
      history.replaceState({ ...baseState(), [NAV_DEPTH_KEY]: navDepth }, '', location.href);
    } catch {
      // Ignore SecurityError in unusual test/sandboxed origins.
    }
  }
  if (nextHash !== currentHash) {
    prevHash = currentHash;
    currentHash = nextHash;
  }
  return forward;
}

/** Our pop landed after the user had gone on to `to`: go there again, in place of the popped layers' entries. */
function restoreNavigation(to: string): void {
  navDepth += 1;
  try {
    // In the same `popstate`, before its `hashchange`: the routers never see the page in between.
    history.pushState({ [NAV_DEPTH_KEY]: navDepth }, '', to);
  } catch {
    // Ignore in restricted environments.
  }
  prevHash = currentHash;
  currentHash = location.hash;
  // Layers opened on that page before a late landing lost their entries with it.
  for (const layer of stack) if (layer.href === to) layer.needsPush = true;
  flushDeferredPushes();
}

function onHashChange(): void {
  if (!hasBrowserHistory()) return;
  recordHashTransition(history.state);
  syncSnapshot();
}

function onPopState(event: PopStateEvent): void {
  if (!hasBrowserHistory()) return;
  const state = event.state ?? history.state;
  const marker = readMarker(state);
  const currentId = marker?.session === sessionId ? marker.id : undefined;

  const prevHref = lastHref;
  const wasStale = lastWasStaleLayer;
  const prevId = lastLayerId;

  // Update depth and hash tracking before invoking callbacks.
  const forward = recordHashTransition(state);
  if (forward && poppingLayers) {
    // A navigation overtook our `history.go(-n)`, which is still to land.
    syncSnapshot();
    return;
  }

  const popping = poppingLayers;
  poppingLayers = undefined;
  // Back onto a popped layer's own entry, long after: the pop never landed, and this is the user's Back.
  const landed = popInFlight || currentId === undefined || !popping?.ids.includes(currentId);
  if (popping?.to && popping.to !== popping.href && landed && location.href === popping.href) {
    clearPopInFlight();
    restoreNavigation(popping.to);
    return;
  }

  // This `popstate` is the completion of our own UI-close `history.go(-n)`:
  // flush any layers that opened while the pop was in flight without closing them.
  if (popInFlight) {
    clearPopInFlight();
    flushDeferredPushes();
    return;
  }

  // If pending UI-close pops were in flight and popstate landed below them, clear them.
  if (pendingPopIds.length > 0 && (currentId === undefined || !pendingPopIds.includes(currentId))) {
    const wasPendingTop = prevId !== undefined && pendingPopIds.includes(prevId);
    pendingPopIds = [];
    if (pendingPopTimer !== undefined) {
      clearTimeout(pendingPopTimer);
      pendingPopTimer = undefined;
    }
    if (wasPendingTop && location.href === prevHref && stack.length === 0) {
      // The user pressed Back right as a layer was already closed via UI (before our timer fired):
      // we just consumed the already-closed layer's entry, so keep going back 1 more step.
      syncSnapshot();
      history.back();
      return;
    }
  }

  // Find which layers in `stack` are above `currentId` and close them top-down.
  let targetIndex = -1;
  if (currentId !== undefined) {
    targetIndex = stack.findIndex((l) => l.id === currentId);
  }

  if (stack.length > 0 && targetIndex < stack.length - 1) {
    // Pop all layers above targetIndex (from top down).
    const toClose = stack.splice(targetIndex + 1);
    for (let i = toClose.length - 1; i >= 0; i--) {
      const layer = toClose[i]!;
      layer.popped = true;
      try {
        layer.onBack();
      } catch {
        // Keep unwinding remaining layers even if one callback throws.
      }
    }
    syncSnapshot();
    return;
  }

  // No active layer was closed. Check if we just stepped off a stale/orphaned layer entry
  // onto the same URL (happens when a user navigated forward from an open sheet, then later
  // pressed Back to the sheet's old URL, and pressed Back again).
  if (wasStale && location.href === prevHref && currentId === undefined) {
    syncSnapshot();
    history.back();
    return;
  }

  syncSnapshot();
}

function flushPendingPops(): void {
  pendingPopTimer = undefined;
  if (!hasBrowserHistory() || pendingPopIds.length === 0) {
    pendingPopIds = [];
    return;
  }
  const ids = pendingPopIds;
  const href = pendingPopHref;
  pendingPopIds = [];
  pendingPopHref = '';

  // Only pop if we are still on the exact same URL and the topmost pending layer is still current.
  if (location.href !== href) return;
  const marker = readMarker(history.state);
  if (!marker || marker.session !== sessionId) return;
  const topId = Math.max(...ids);
  if (marker.id !== topId) return;

  popInFlight = true;
  poppingLayers = { href, ids };
  if (popInFlightTimer !== undefined) clearTimeout(popInFlightTimer);
  popInFlightTimer = setTimeout(() => {
    clearPopInFlight();
    flushDeferredPushes();
  }, 250);
  history.go(-ids.length);
}

/**
 * Install global `popstate` and `hashchange` listeners once.
 * Safe to call multiple times (idempotent) and safe in SSR/node environments.
 */
export function installHistoryTracker(): void {
  if (installed || !hasBrowserHistory()) return;
  installed = true;
  currentHash = location.hash;
  const existingDepth = readDepth(history.state);
  if (existingDepth !== undefined) {
    navDepth = existingDepth;
  } else {
    navDepth = 0;
    try {
      history.replaceState({ ...baseState(), [NAV_DEPTH_KEY]: 0 }, '', location.href);
    } catch {
      // Ignore in restricted environments.
    }
  }
  syncSnapshot();
  window.addEventListener('popstate', onPopState);
  window.addEventListener('hashchange', onHashChange);
}

/**
 * Push a UI layer (modal dialog, bottom sheet, or in-page drill-down view) onto browser history.
 *
 * Returns a `release()` cleanup function to call when the layer closes/unmounts.
 * - If the layer was closed by browser Back (`popstate`), `onBack()` is invoked and `release()` is a no-op.
 * - If the layer was closed by UI (button, Escape, backdrop), `release()` pops its history entry cleanly.
 */
export function pushHistoryLayer(onBack: () => void): () => void {
  if (!hasBrowserHistory()) return () => {};
  installHistoryTracker();

  const id = ++nextLayerId;
  const href = location.href;
  const entry: LayerEntry = { id, href, onBack, popped: false };

  if (popInFlight) {
    // Wait for the previous layer's `history.go(-n)` popstate to settle before pushing
    // so the in-flight pop doesn't immediately close this newly opened layer.
    entry.needsPush = true;
    stack.push(entry);
  } else {
    // If a previous layer just closed in this same render/tick and is waiting to pop,
    // reuse its history entry via `replaceState` instead of leaving a dead entry behind.
    const currentMarker = readMarker(history.state);
    const reuseIdx =
      pendingPopHref === href && currentMarker?.session === sessionId
        ? pendingPopIds.indexOf(currentMarker.id)
        : -1;

    if (reuseIdx >= 0) {
      pendingPopIds.splice(reuseIdx, 1);
      if (pendingPopIds.length === 0 && pendingPopTimer !== undefined) {
        clearTimeout(pendingPopTimer);
        pendingPopTimer = undefined;
      }
      try {
        const next = { ...baseState(), [STATE_KEY]: { id, session: sessionId } satisfies LayerMarker };
        history.replaceState(next, '', href);
      } catch {
        // Ignore in restricted environments.
      }
    } else {
      try {
        const next = { ...baseState(), [STATE_KEY]: { id, session: sessionId } satisfies LayerMarker };
        history.pushState(next, '', href);
      } catch {
        // Ignore in restricted environments.
      }
    }

    stack.push(entry);
    syncSnapshot();
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;

    const idx = stack.indexOf(entry);
    if (idx >= 0) stack.splice(idx, 1);

    if (entry.popped || entry.needsPush) return;
    if (!hasBrowserHistory()) return;

    // If the URL already changed (e.g. a link inside the sheet navigated away), do not pop.
    if (location.href !== entry.href) return;
    const marker = readMarker(history.state);
    if (!marker || marker.session !== sessionId) return;

    // Queue this layer's entry for deferred pop so synchronous/microtask navigations
    // or immediate replacement layers can see and cancel/reuse it.
    if (pendingPopHref !== entry.href) {
      pendingPopIds = [];
      pendingPopHref = entry.href;
    }
    pendingPopIds.push(entry.id);
    if (pendingPopTimer !== undefined) clearTimeout(pendingPopTimer);
    pendingPopTimer = setTimeout(flushPendingPops, 0);
  };
}

/** Whether the user has in-app history behind the current entry (i.e. did not land here directly). */
export function canGoBack(): boolean {
  if (!hasBrowserHistory()) return false;
  installHistoryTracker();
  return navDepth > 0 || stack.length > 0;
}

/** The previous hash within this app session, if any. */
export function previousAppHash(): string | undefined {
  if (!hasBrowserHistory()) return undefined;
  installHistoryTracker();
  return navDepth > 0 ? prevHash : undefined;
}

/**
 * Go back along the user's actual navigation path if they came from another screen in this
 * app session; otherwise navigate to `fallbackHash` (replacing the current entry so Back
 * doesn't loop).
 */
export function goBackOr(fallbackHash: string): void {
  if (!hasBrowserHistory()) return;
  installHistoryTracker();
  if (canGoBack()) {
    history.back();
    return;
  }
  const u = new URL(location.href);
  u.hash = fallbackHash;
  location.replace(u.href);
}

/** Current number of active history layers (for tests/diagnostics). */
export function activeHistoryLayerCount(): number {
  return stack.length;
}

/** Reset internal state (unit tests only). */
export function resetHistoryLayersForTests(): void {
  if (pendingPopTimer !== undefined) {
    clearTimeout(pendingPopTimer);
    pendingPopTimer = undefined;
  }
  clearPopInFlight();
  poppingLayers = undefined;
  if (installed && typeof window !== 'undefined') {
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener('hashchange', onHashChange);
  }
  installed = false;
  stack.length = 0;
  pendingPopIds = [];
  pendingPopHref = '';
  lastHref = '';
  lastLayerId = undefined;
  lastWasStaleLayer = false;
  navDepth = 0;
  prevHash = undefined;
  currentHash = '';
  nextLayerId = 0;
}
