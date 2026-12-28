import { lazy, Suspense, useEffect, useState } from 'react';
import type { StageHost } from './host.ts';
import type { Bus } from './protocol.ts';

const ConnectDialog = lazy(() => import('./ConnectDialog.tsx'));

/** A page that starts or changes over is not out of date yet. */
const PATIENCE_MS = 3000;
/** One that never followed a booth waits for the hub, which may only be starting again. */
const HUB_MS = 15_000;

/** On a page that follows a booth (design/42 step 12): when it no longer does, it says so and how to get it back. */
export function Following({ host, bus }: { host: StageHost; bus: Bus }) {
  const { paired, able } = host.follow;
  const lost = able && bus === 'none';
  const [late, setLate] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!lost) {
      setLate(false);
      setOpen(false);
      return;
    }
    const t = setTimeout(() => setLate(true), paired ? PATIENCE_MS : HUB_MS);
    return () => clearTimeout(t);
  }, [lost, paired]);
  if (!lost || !late) return null;
  return (
    <>
      <div
        className={paired ? 'out-of-date' : 'out-of-date quiet'}
        role="alert"
        data-out-of-date={paired ? 'lost' : 'new'}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span>
          {paired ? (
            <>
              <b>Out of date.</b> This screen does not follow the booth.
            </>
          ) : (
            'No connection to the hub.'
          )}
        </span>
        <button type="button" onClick={() => setOpen(true)}>
          Connect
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
