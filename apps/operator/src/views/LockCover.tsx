import { type FocusEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { installDialogEscape, registerModal } from '../components/dialogEscape.ts';
import { signedOutMessage } from '../lib/hubStatus.ts';
import { hubAnswers } from '../pages.ts';
import { openWithoutHub, useLock } from '../services/lock.ts';
import { useLive } from '../state/live.ts';
import { useSession } from '../state/session.ts';
import { useMustStay } from './auth/ArrivalHost.tsx';
import { LoginView } from './auth/LoginView.tsx';

/** Asked again this often while the page is locked; two misses in a row and the hub counts as away. */
const ASK_MS = 3000;
const MISSES = 2;

/** Whether the hub has stopped answering, asked while `on`. */
function useHubAway(on: boolean): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    let misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const ok = await hubAnswers();
      if (gone) return;
      misses = ok ? 0 : misses + 1;
      setAway(misses >= MISSES);
      timer = setTimeout(() => void ask(), ASK_MS);
    };
    void ask();
    return () => {
      gone = true;
      clearTimeout(timer);
      setAway(false);
    };
  }, [on]);
  return away;
}

/**
 * The sign-in of a page that was signed out. A booth computer that cannot ask the hub for its PIN opens without it
 * (design/32 §3.4): a service must be able to start on a Sunday whatever has failed.
 */
export function SignInAgain({ autoFocus, over = false }: { autoFocus: boolean; over?: boolean }) {
  const booth = useSession((s) => !!s.me?.boothComputer);
  const locking = useLock((s) => s.locking);
  const away = useHubAway(booth || locking);
  if (away) return <OpenWithoutHub />;
  if (locking)
    return (
      <div className="center" data-locking>
        <span className="muted">Locking…</span>
      </div>
    );
  return <LoginView autoFocus={autoFocus} over={over} />;
}

export function OpenWithoutHub() {
  return (
    <div className="center">
      <div className="card col" style={{ width: 400, gap: 12, padding: 24 }} data-open-without-hub>
        <h2 style={{ margin: 0 }}>The hub does not answer</h2>
        <span>
          The PIN cannot be checked now. You can open Booth from the copy on this computer and run a service
          with it. When the hub is back, it asks for the PIN again.
        </span>
        <button type="button" className="primary big" autoFocus onClick={openWithoutHub}>
          Open without the PIN
        </button>
        <span className="muted small" role="status">
          Still trying to reach the hub…
        </span>
      </div>
    </div>
  );
}

/** The text field that has the focus. A button that had it does not get it back: Space would press it again. */
function typedIn(): HTMLElement | undefined {
  if (typeof document === 'undefined') return undefined;
  const a = document.activeElement;
  return a instanceof HTMLElement && a.matches('input, textarea, select, [contenteditable="true"]')
    ? a
    : undefined;
}

/**
 * Over the page whose session ended: the sign-in, with the page as it was behind it. On a booth computer that is how it
 * looks when locked, so there nothing behind can be reached with the keys either. While this PC runs the outputs it is a
 * card in the corner, and the page and its keys stay usable (design/15 "Session expiry").
 */
export function LockCover({ fallback }: { fallback: boolean }) {
  const me = useSession((s) => s.me);
  const booth = !!me?.boothComputer;
  const stay = useMustStay(fallback);
  const locking = useLock((s) => s.locking);
  const wall = (booth || locking) && !fallback;
  const box = useRef<HTMLDivElement>(null);
  // The field someone was typing in; read before the PIN takes the focus.
  const [typing] = useState(typedIn);
  /** The control in the cover that had the focus last: the PIN, mostly. */
  const last = useRef<HTMLElement>(undefined);
  useEffect(() => {
    const el = box.current;
    if (!wall || !el) return;
    const behind = new Set<Element>();
    const cover = () => {
      for (const c of el.parentElement?.children ?? [])
        if (c !== el && !c.hasAttribute('inert')) {
          c.setAttribute('inert', '');
          behind.add(c);
        }
    };
    cover();
    // A question that is asked while the computer is locked (a save the hub refused) waits behind the lock as well.
    const watch = new MutationObserver(cover);
    if (el.parentElement) watch.observe(el.parentElement, { childList: true });
    // As a dialog over whatever dialog was open: that one would otherwise take the focus back from the PIN.
    const off = registerModal(el, document, true);
    // Escape would close that dialog behind the lock, with what was typed in it.
    const offEscape = installDialogEscape(() => undefined, window, true);
    return () => {
      watch.disconnect();
      // First: nothing inert can take the focus back.
      for (const c of behind) c.removeAttribute('inert');
      offEscape();
      off();
      // Not when the cover goes because this computer runs the service alone now: Space is a key of the service then.
      if (typing?.isConnected && useLive.getState().authority !== 'fallback')
        typing.focus({ preventScroll: true });
    };
  }, [wall, typing]);
  return (
    <div
      ref={box}
      className={fallback ? 'signin-overlay nonmodal' : 'signin-overlay'}
      data-session-expired
      data-session-expired-mode={fallback ? 'fallback' : 'hub'}
      {...(wall
        ? {
            'data-locked': '',
            'data-keys': 'off',
            tabIndex: -1,
            // No key typed here is the page's behind it, which listens on the window. Tab is the cover's own trap.
            onKeyDown: (e: KeyboardEvent) => {
              if (e.key !== 'Tab') e.stopPropagation();
            },
            // Focus that was taken from the cover comes back to its box: from there to the PIN.
            onFocus: (e: FocusEvent) => {
              if (e.target !== e.currentTarget) last.current = e.target as HTMLElement;
              else if (last.current && box.current?.contains(last.current)) last.current.focus();
            },
          }
        : {})}
    >
      <div className="banner">
        {wall
          ? 'This computer is locked. What was open is still there, and the screens go on as they are.'
          : signedOutMessage(me, fallback)}
      </div>
      {/* No autofocus on the PIN while the keys run the service: a focused text field eats Space. */}
      <SignInAgain autoFocus={!fallback} over={stay} />
    </div>
  );
}
