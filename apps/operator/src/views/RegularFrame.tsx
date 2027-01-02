import { type ReactNode, useEffect, useState } from 'react';
import { ConfirmHost } from '../components/Confirm.tsx';
import { ContextMenuHost } from '../components/ContextMenu.tsx';
import { DialogHost } from '../components/DialogHost.tsx';
import { ErrorBoundary, PageError } from '../components/ErrorBoundary.tsx';
import { useCoarsePointer } from '../components/pointer.ts';
import { StatusBar } from '../components/StatusBar.tsx';
import { Toasts } from '../components/Toasts.tsx';
import { UpdatingOverlay } from '../components/UpdatingScreen.tsx';
import { useResetScroll } from '../hooks.ts';
import type { Profile } from '../lib/capabilities.ts';
import type { Layout } from '../lib/layout.ts';
import type { Route } from '../lib/route.ts';
import { chunk, PAGES } from '../pages.ts';
import { useBand } from '../state/band.ts';
import { LockCover } from './LockCover.tsx';
import { Nav } from './Nav.tsx';
import { AskRoom } from './rooms/RoomPicker.tsx';

/** Not React.lazy: one that cannot be loaded would take the whole window with it, since no boundary stands over it. */
const PALETTE = chunk('../components/CommandPalette.tsx', () =>
  import('../components/CommandPalette.tsx').then((m) => m.CommandPalette),
);

/** What App hands a frame: the session, the route and its decided body (design/28 §3.1). */
export type FrameProps = {
  role: 'operate' | 'edit';
  route: Route;
  profile: Profile;
  layout: Layout;
  /** The session ended under a running operator: the sign-in sits over the frame. */
  signedOut: boolean;
  /** This PC is the fallback authority: the sign-in is a card, not a wall (no autofocus). */
  fallback: boolean;
  body: ReactNode;
};

/**
 * The regular frame (the venue PC, the iPad, an Android tablet): the top nav, `.page` (the one scroller)
 * with the page's error boundary, the desktop studio status bar, lazy Command Palette (⌘K), the toasts,
 * confirm dialog, context menu, update overlay, and sign-in over a running operator.
 */
export function RegularFrame({ role, route, profile, signedOut, fallback, body }: FrameProps) {
  const coarse = useCoarsePointer();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const routeKey = JSON.stringify(route);
  const after = useBand((s) => s.after);
  const pageRef = useResetScroll<HTMLDivElement>(routeKey);

  useEffect(() => {
    if (coarse || signedOut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [coarse, signedOut]);

  return (
    <div className={`app app-route-${route.name}${!coarse ? ' has-statusbar' : ''}`}>
      <Nav
        role={role}
        route={route}
        profile={profile}
        onOpenPalette={!coarse ? () => setPaletteOpen(true) : undefined}
      />
      <div ref={pageRef} className="page">
        <ErrorBoundary
          key={route.name}
          name={`page ${route.name}`}
          resetKey={routeKey}
          fallback={(retry) => <PageError route={route.name} retry={retry} />}
        >
          {body}
        </ErrorBoundary>
      </div>
      {!coarse && <StatusBar onLive={route.name === 'live'} />}
      {paletteOpen && !signedOut && (
        <DialogHost
          chunk={PALETTE}
          props={{ role, profile, onClose: () => setPaletteOpen(false) }}
          name="palette"
          title="Search"
          loading={null}
        />
      )}
      {after && !signedOut && (
        <DialogHost
          chunk={PAGES.after}
          props={{ plan: after, onClose: () => useBand.setState({ after: undefined }) }}
          name="after"
          title="What was different"
        />
      )}
      <Toasts />
      <ConfirmHost />
      <ContextMenuHost />
      <UpdatingOverlay />
      {role === 'operate' && profile === 'full' && !signedOut && <AskRoom />}
      {signedOut && <LockCover fallback={fallback} />}
    </div>
  );
}
