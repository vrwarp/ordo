/**
 * Leaving Booth while it runs a service (design/15 "Leaving during a service"). A tab closed by mistake takes the
 * keyboard, the Stream Deck and the way to the output windows with it, and the service itself when this computer
 * runs it without the hub. So the browser asks first, as it does for unsaved work.
 */

/** What the page knows when the browser is about to leave it (`beforeunload`). */
export type Leaving = {
  /** The page starts again by itself, or someone signs out (`markBypassBeforeUnload`): nobody is to be asked. */
  bypass: boolean;
  /** Something is unsaved, or a save is still on its way. */
  pending: boolean;
  /** This page runs services (its core's role is operate), and one is live. */
  live: boolean;
  /** The page reloads at a button of its own that says so (`reloadKnowingly`). */
  knowingly: boolean;
};

/** Whether the browser is to ask before the page goes. */
export function asksBeforeLeaving(l: Leaving): boolean {
  if (l.bypass) return false;
  return l.pending || (l.live && !l.knowingly);
}

let knowing = false;

/**
 * Reloads the page at a button that says so ("Reload page" of a red state), or after a question of its own (another
 * room while this one is live): the running service is then no reason for the browser to ask once more. Unsaved work
 * still is.
 */
export function reloadKnowingly(reload: () => void = () => location.reload()): void {
  knowing = true;
  reload();
}

/** Whether the leaving that begins now is `reloadKnowingly`'s. It holds once: a reload somebody cancelled is over. */
export function takeKnowing(): boolean {
  const was = knowing;
  knowing = false;
  return was;
}
