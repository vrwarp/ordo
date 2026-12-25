import { type RefObject, useEffect, useState } from 'react';
import { useLive } from '../state/live.ts';
import { closeContextMenu } from './ContextMenu.tsx';
import { installDialogEscape, registerModal } from './dialogEscape.ts';

/**
 * A sign-in that covers the page of somebody who is not here (LockCover.tsx, decks/App.tsx): what is behind it stays as it
 * was, and nothing there can be seen, clicked, typed into or read out. For as long as `on`.
 */

const walls: HTMLElement[] = [];
/** A sign-in link pasted into the address of a covered page opens over the cover (views/auth/ArrivalHost.tsx). */
const arrival = () => document.querySelector<HTMLElement>('[data-arrival-over]');
const inFront = (wall: HTMLElement, n: unknown): boolean =>
  n instanceof Node && (wall.contains(n) || !!arrival()?.contains(n));

const KEYS = ['keydown', 'keypress', 'keyup', 'copy', 'cut', 'paste'] as const;
/**
 * No key reaches the page behind, which listens on the window and the document, in the capture phase too: a crop or the
 * recording of a key would take even the digits of the PIN. Inside the cover the browser still does what the key is for;
 * Tab goes on to the cover's own trap (dialogEscape.ts). A control that is gone or disabled leaves the focus on the body:
 * a key pressed there does nothing but bring it back.
 */
function gate(e: Event): void {
  const wall = walls.at(-1);
  if (!wall) return;
  const inside = inFront(wall, e.target);
  const tab = e instanceof KeyboardEvent && e.key === 'Tab';
  if (inside && tab) return;
  e.stopImmediatePropagation();
  if (inside) return;
  e.preventDefault();
  if (e.type === 'keydown') wall.focus({ preventScroll: true });
}
// When the module loads: a listener on the window runs in the order it was added, and this one has to be the first.
if (typeof window !== 'undefined') for (const t of KEYS) window.addEventListener(t, gate, true);

/** The text field that has the focus. A button that had it does not get it back: Space would press it again. */
function typedIn(): HTMLElement | undefined {
  if (typeof document === 'undefined') return undefined;
  const a = document.activeElement;
  return a instanceof HTMLElement && a.matches('input, textarea, select, [contenteditable="true"]')
    ? a
    : undefined;
}

/**
 * In full screen the browser draws that element and nothing else, so a cover beside it would not be seen: full screen ends,
 * at once and for as long as the cover is there, and what was in it is hidden until it has. Returns the end of it.
 */
export function endFullScreen(wall: Node, doc: Document = document): () => void {
  let hidden: HTMLElement | undefined;
  const show = () => {
    hidden?.style.removeProperty('visibility');
    hidden = undefined;
  };
  const look = () => {
    const full = doc.fullscreenElement as HTMLElement | null;
    if (full !== hidden) show();
    if (!full || full.contains(wall)) return;
    hidden = full;
    full.style.visibility = 'hidden';
    void doc.exitFullscreen().catch(() => undefined);
  };
  look();
  doc.addEventListener('fullscreenchange', look);
  return () => {
    doc.removeEventListener('fullscreenchange', look);
    show();
  };
}

export function useWall(box: RefObject<HTMLElement | null>, on: boolean): void {
  // The field someone was typing in; read before the sign-in takes the focus.
  const [typing] = useState(typedIn);
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    // A menu lies above every layer and is no dialog's: it would stay over the cover.
    closeContextMenu();
    walls.push(el);
    const offFull = endFullScreen(el);
    // The browser's tab says it too: the page that prints a deck has its name there.
    const title = document.title;
    document.title = 'ordo';
    const behind = new Set<Element>();
    const cover = () => {
      for (const c of el.parentElement?.children ?? [])
        if (c !== el && !c.hasAttribute('inert')) {
          c.setAttribute('inert', '');
          behind.add(c);
        }
    };
    cover();
    // A question that is asked meanwhile (a save the hub refused) waits behind the cover as well.
    const watch = new MutationObserver(cover);
    if (el.parentElement) watch.observe(el.parentElement, { childList: true });
    // The control that had the focus last, a PIN mostly: focus that lands on the box goes to it.
    let last: HTMLElement | undefined;
    const onFocus = (e: FocusEvent) => {
      if (e.target !== el) last = e.target as HTMLElement;
      else if (last && el.contains(last)) last.focus();
    };
    el.addEventListener('focusin', onFocus);
    // The sign-in shows its next page: the button that was pressed is gone, and the focus with it.
    const next = new MutationObserver(() => {
      if (!inFront(el, document.activeElement) && !arrival()) el.focus({ preventScroll: true });
    });
    next.observe(el, { childList: true, subtree: true });
    // As a dialog over whatever dialog was open: that one would otherwise take the focus back.
    const off = registerModal(
      {
        contains: (n) => inFront(el, n),
        focus: (o) => {
          if (!arrival()) el.focus(o);
        },
        querySelectorAll: (s) => (arrival() ?? el).querySelectorAll(s),
      },
      document,
      true,
    );
    // Escape would close that dialog behind the cover, with what was typed in it.
    const offEscape = installDialogEscape(() => undefined, window, true);
    return () => {
      walls.splice(walls.indexOf(el), 1);
      offFull();
      if (document.title === 'ordo') document.title = title;
      watch.disconnect();
      next.disconnect();
      el.removeEventListener('focusin', onFocus);
      // First: nothing inert can take the focus back.
      for (const c of behind) c.removeAttribute('inert');
      offEscape();
      off();
      // Not when the cover goes because this computer runs the service alone now: Space is a key of the service then.
      if (typing?.isConnected && useLive.getState().authority !== 'fallback')
        typing.focus({ preventScroll: true });
    };
  }, [box, on, typing]);
}

/** What the cover's element has while it is one. */
export const WALL = { 'data-locked': '', 'data-keys': 'off', tabIndex: -1 } as const;
