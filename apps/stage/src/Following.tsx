import { lazy, Suspense, useEffect, useState } from 'react';
import type { StageHost } from './host.ts';
import type { Bus } from './protocol.ts';

const ConnectDialog = lazy(() => import('./ConnectDialog.tsx'));

/** A page that starts or changes over is not out of date yet. */
const PATIENCE_MS = 3000;

/** On a page that follows a booth (design/40 step 12): when it no longer does, it says so and how to get it back. */
export function Following({ host, bus }: { host: StageHost; bus: Bus }) {
  const lost = host.follow.paired && bus === 'none';
  const [late, setLate] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!lost) {
      setLate(false);
      setOpen(false);
      return;
    }
    const t = setTimeout(() => setLate(true), PATIENCE_MS);
    return () => clearTimeout(t);
  }, [lost]);
  if (!lost || !late) return null;
  return (
    <>
      <div className="out-of-date" role="alert" data-out-of-date onPointerDown={(e) => e.stopPropagation()}>
        <span>
          <b>Out of date.</b> This screen does not follow the booth.
        </span>
        <button type="button" onClick={() => setOpen(true)}>
          Connect with a code
        </button>
      </div>
      {open && (
        <Suspense fallback={null}>
          <ConnectDialog host={host} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
