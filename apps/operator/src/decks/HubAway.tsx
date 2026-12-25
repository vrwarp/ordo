import { DEMO } from '@ordo/client';
import { useEffect, useState } from 'react';
import { useLive } from '../state/live.ts';

/** A hub that restarts is back sooner than this: nothing is said about it. */
const SAID_AFTER_MS = 3000;

/**
 * One line for as long as the hub cannot be reached, on Home and over the editor: what is typed is not lost. A hub that
 * refuses the session is there: the sign-in says so.
 */
export function HubAway() {
  const away = useLive((s) => !s.hubConnected && !s.hubRefused) && !DEMO;
  const [said, setSaid] = useState(false);
  useEffect(() => {
    if (!away) return setSaid(false);
    const t = setTimeout(() => setSaid(true), SAID_AFTER_MS);
    return () => clearTimeout(t);
  }, [away]);
  if (!away || !said) return null;
  return (
    <div className="hub-away" role="status" data-hub-away>
      The church's server cannot be reached. Your changes are kept on this computer and are saved when it is
      back.
    </div>
  );
}
