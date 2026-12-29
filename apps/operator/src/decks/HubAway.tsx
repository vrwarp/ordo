import { DEMO, isLocalTransport } from '@ordo/client';
import { useEffect, useState } from 'react';
import { useLive } from '../state/live.ts';

/** A hub that restarts is back sooner than this: nothing is said about it. */
const SAID_AFTER_MS = 3000;

/**
 * One line for as long as the hub cannot be reached, on Home and over the editor: what is typed is not lost. A hub that
 * refuses the session is there: the sign-in says so.
 */
export function HubAway({ home = false }: { home?: boolean }) {
  const kept = useLive((s) => Object.values(s.kept).some((k) => k.state === 'ready'));
  const away = useLive((s) => !s.hubConnected && !s.hubRefused) && !DEMO && !isLocalTransport();
  const [said, setSaid] = useState(false);
  useEffect(() => {
    if (!away) return setSaid(false);
    const t = setTimeout(() => setSaid(true), SAID_AFTER_MS);
    return () => clearTimeout(t);
  }, [away]);
  if (!away || !said) return null;
  return (
    <div className="hub-away" role="status" data-hub-away>
      The hub can’t be reached. Your changes are kept on this computer and will be saved when it reconnects.
      {home && kept && ' Decks marked “On this computer” can be presented as usual.'}
    </div>
  );
}
