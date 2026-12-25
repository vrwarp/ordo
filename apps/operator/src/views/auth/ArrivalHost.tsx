import { PageHost } from '../../components/PageHost.tsx';
import { deviceProfile } from '../../lib/capabilities.ts';
import { controller } from '../../services/controller.ts';
import { useLive } from '../../state/live.ts';
import { hasAnyPendingWork, useUnsaved } from '../../state/unsaved.ts';
import { useArrival } from './arrival.ts';
import { ARRIVAL } from './chunks.ts';

/** What an address with a sign-in in it shows in place of the app, before anything of the app starts (arrival.ts). */
export function ArrivalPage() {
  return <PageHost name="signin" chunk={ARRIVAL} props={{ over: false }} />;
}

/** The same over an app that runs already: the link was pasted into its address bar. It stays open under it. */
export function ArrivalOver() {
  const on = useArrival((s) => !!s.now);
  if (!on || !controller()) return null;
  return (
    <div className="signin-overlay" data-arrival-over data-keys="off">
      <PageHost name="signin" chunk={ARRIVAL} props={{ over: true }} />
    </div>
  );
}

/**
 * Something here would be lost if this page went to Google and came back: a service this computer operates, a show,
 * unsaved work. An iPad or a phone only looks at a service, and loses nothing.
 * Then the sign-in opens a second window (SignIn.tsx).
 */
export function useMustStay(show = false): boolean {
  const live =
    useLive((s) => s.state.mode === 'live') && deviceProfile(controller()?.role ?? null) === 'full';
  const unsaved = useUnsaved((s) => hasAnyPendingWork(s.items));
  return show || live || unsaved;
}
