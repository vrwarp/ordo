import { useEffect, useRef, useState } from 'react';
import { endFullScreen, useWall, WALL } from '../components/useWall.ts';
import { signedOutMessage } from '../lib/hubStatus.ts';
import { hubAnswers } from '../pages.ts';
import { isBooth, lockedHere, openWithoutHub, useLock } from '../services/lock.ts';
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
 * (design/34 §3.4): a service must be able to start on a Sunday whatever has failed.
 */
export function SignInAgain({ autoFocus, over = false }: { autoFocus: boolean; over?: boolean }) {
  const booth = useSession(isBooth);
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
        <h2 style={{ margin: 0 }}>The hub isn’t responding</h2>
        <span>
          The PIN can’t be checked right now. You can open Booth using the copy on this computer and run a
          service with it. When the hub reconnects, it will ask for the PIN again.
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

/**
 * Over the page whose session ended: the sign-in, with the page as it was behind it. On a booth computer that is how it
 * looks when locked, so there nothing behind can be reached with the keys either. While this PC runs the outputs it is a
 * card in the corner, and the page and its keys stay usable (design/15 "Session expiry").
 */
export function LockCover({ fallback }: { fallback: boolean }) {
  const me = useSession((s) => s.me);
  const booth = useSession(isBooth);
  const stay = useMustStay(fallback);
  const locking = useLock((s) => s.locking);
  // Read once: what ended the session of this page, whatever other tabs do after it.
  const [locked] = useState(lockedHere);
  const wall = (booth || locking) && !fallback;
  const box = useRef<HTMLDivElement>(null);
  useWall(box, wall);
  // Not the wall, but still the way in: beside something in full screen it would not be seen (useWall.ts).
  useEffect(
    () => (fallback || wall || !box.current ? undefined : endFullScreen(box.current)),
    [fallback, wall],
  );
  return (
    <div
      ref={box}
      className={fallback ? 'signin-overlay nonmodal' : 'signin-overlay'}
      data-session-expired
      data-session-expired-mode={fallback ? 'fallback' : 'hub'}
      {...(wall ? WALL : {})}
    >
      <div className="banner">{signedOutMessage(me, fallback, locked)}</div>
      {/* No autofocus on the PIN while the keys run the service: a focused text field eats Space. */}
      <SignInAgain autoFocus={!fallback} over={stay} />
    </div>
  );
}
