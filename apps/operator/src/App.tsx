import { apiRoom, DEMO } from '@ordo/client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PageHost } from './components/PageHost.tsx';
import { PageError } from './components/ErrorBoundary.tsx';
import { UpdateFailedScreen } from './components/UpdatingScreen.tsx';
import { t, uiLanguage } from './i18n/index.ts';
import { forBand } from './lib/route.ts';
import { toBand } from './lib/toBand.ts';
import { deviceProfile, requestPersistentStorage, useProfile } from './lib/capabilities.ts';
import { type Layout, thisIsPhone, useLayout } from './lib/layout.ts';
import { asksBeforeLeaving, takeKnowing } from './lib/leaveGuard.ts';
import { useRestricted } from './hooks.ts';
import { pageFor, routeHash } from './lib/route.ts';
import { watchVenueLive } from './lib/venueLive.ts';
import {
  type Chunk,
  hubAnswers,
  OPERATE,
  PAGES,
  preloadFor,
  REGULAR_FULL,
  retryOrReload,
  useChunk,
  useChunkStatus,
  useGate,
  VENUE_CRITICAL,
} from './pages.ts';
import { controller, startController, testMode } from './services/controller.ts';
import { syncFonts } from './services/fonts.ts';
import { installIdleLock, isBooth, resumeLock, useLock } from './services/lock.ts';
import { thumbs } from './services/thumbs.ts';
import { installUpdateGuard, useUpdate } from './services/update.ts';
import { journalLeaving, shouldBypassBeforeUnload } from './state/draftJournal.ts';
import { useLibrary } from './state/library.ts';
import { useLive } from './state/live.ts';
import { mayPromptRecovery, offerDraftRecovery, type RecoveryGate } from './state/recoveryGate.ts';
import {
  askQuietly,
  HUB_UNREACHABLE,
  refreshSession,
  roleNow,
  looksOnly,
  thisApp,
  useSession,
  watchOtherTabs,
} from './state/session.ts';
import { toast } from './state/toasts.ts';
import { saveForOthers } from './state/signOut.ts';
import { hasAnyPendingWork } from './state/unsaved.ts';
import { navigate, useRoute } from './useRoute.ts';
import { LibraryView } from './views/library/LibraryView.tsx';
import { useArrival } from './views/auth/arrival.ts';
import { ArrivalOver, ArrivalPage } from './views/auth/ArrivalHost.tsx';
import { SignInAgain } from './views/LockCover.tsx';
import { RegularFrame } from './views/RegularFrame.tsx';

/*
 * Pages come from the registry (src/pages.ts): loaded when first needed, or preloaded at startup on a regular
 * device, and rendered synchronously once loaded (no React.lazy, whose Suspense fallback costs about 300 ms on
 * every first open). The service worker precaches them, so they open offline as the rest of the app does.
 */

// What a deck looks like is kept on the hub for everyone (services/thumbStore.ts).
thumbs.keepWith(() => import('./services/thumbStore.ts').then((m) => m.createThumbStore()));

export function App() {
  return (
    <>
      <AppPage />
      <ArrivalOver />
    </>
  );
}

function AppPage() {
  // The layout class, once, from the device's capability profile (never the session's: lib/layout.ts), except for someone who
  // only looks at Booth.
  const looks = useSession(looksOnly);
  const layout = useLayout(deviceProfile('operate'), useRoute().name, looks);
  // A compact device that is not a phone (an iPad leaving a narrow Split View) turns regular: load the regular
  // pages it can now open (a no-op where main.tsx already started them; a regular device turning compact keeps
  // what it has).
  useEffect(() => {
    if (layout === 'regular' && !thisIsPhone()) preloadFor('regular', deviceProfile('operate'), false);
  }, [layout]);
  const session = useSession();
  const updateFailed = useUpdate((u) => u.phase === 'failed');
  const arrival = useArrival((s) => !!s.now);
  useEffect(() => {
    if (!updateFailed) void refreshSession();
  }, [updateFailed]);
  useEffect(() => {
    if (session.status !== 'error') return;
    const t = setInterval(() => void refreshSession(), 5000);
    return () => clearInterval(t);
  }, [session.status]);

  // The booth computer was locked, and the hub has not heard of it yet: signed out, whatever the session says.
  const locking = useLock((s) => s.locking);
  useEffect(resumeLock, []);
  // Somebody signs out in another tab of this browser.
  useEffect(watchOtherTabs, []);
  const mayNotRun = useMayNotRun();

  // A stale tab that could not update: no hub connection is started, so the reload loop stops here.
  if (updateFailed) return <UpdateFailedScreen />;
  // A sign-in link, an invitation or the way back from Google (design/34 §3) comes before the shell mounts; over one
  // that runs already it is a layer of its own (ArrivalOver).
  if (arrival && !controller()) return <ArrivalPage />;
  // The waits before the shell: the compact layout in its own words (design/28 §2.12), the regular as before.
  const compact = layout === 'compact';
  const connecting = (
    <div className="center">
      <span className="muted" data-connecting>
        {compact ? t('shell.connecting') : 'Connecting to the hub…'}
      </span>
    </div>
  );
  if (session.status === 'loading') return connecting;
  // Signed out on the booth computer, and the hub is away: it opens as when it was locked (design/34 §3.4).
  if (session.status === 'error' && !session.me && session.error === HUB_UNREACHABLE && isBooth(session))
    return <SignInAgain autoFocus />;
  if (session.status === 'error' && !session.me)
    return (
      <div className="center">
        <div className="card col" style={{ width: 380 }}>
          <h2>ordo</h2>
          <div className="banner red" data-session-error>
            {compact && session.error === HUB_UNREACHABLE ? t('shell.unreachable') : session.error}
          </div>
          <button type="button" onClick={() => void refreshSession()}>
            {t('shell.retry')}
          </button>
        </div>
      </div>
    );
  // Somebody of the band signed in here (whatever they may do in Booth), for the band's page.
  const person = session.me?.person;
  if (forBand() && (person ? person.booth !== 'none' : roleNow(session))) {
    toBand();
    return connecting;
  }
  // The first-run setup comes from the registry (B2 Q99.a); while it loads, the session wait's words stay.
  if (session.me?.setupRequired)
    return <PageHost name="hubSetup" chunk={PAGES.hubSetup} props={{}} loading={connecting} />;
  const now = roleNow(session);
  const role = locking || mayNotRun ? null : now;
  if (role !== 'operate' && role !== 'edit') {
    // The session ended under a running operator (review item 5): keep the shell, its output windows and
    // the core mounted (the outputs stay on the hub) and sign in over it.
    const running = controller()?.role;
    // The same element tree as a signed-in session (OperateGate, then Shell): the Shell stays mounted.
    if (running) return <OperateGate role={running} layout={layout} signedOut />;
    return <SignInAgain autoFocus />;
  }
  return <OperateGate role={role} layout={layout} />;
}

/**
 * This page runs the service without the hub, and the hub knows its sign-in as one that may only prepare: the booth
 * computer was opened without the hub, or the person's access was changed. The service goes on, and the sign-in is asked for
 * as when a session ends. When the hub takes the page back, somebody has signed in: it stays so until the page knows who.
 */
function useMayNotRun(): boolean {
  const alone = useLive((s) => s.authority === 'fallback');
  const edits = useSession((s) => !!s.me?.accounts && roleNow(s) === 'edit');
  const runs = alone && edits && controller()?.role === 'operate';
  const [ran, setRan] = useState(false);
  if (runs && !ran) setRan(true);
  if (ran && !edits) setRan(false);
  useEffect(() => {
    if (!ran || alone) return;
    let on = true;
    void askQuietly().then((said) => on && said && setRan(false));
    return () => {
      on = false;
    };
  }, [ran, alone]);
  const stays = runs || (ran && edits);
  // Without a service the page is what the hub says, and says why Live is gone.
  const role = useSession(roleNow);
  const before = useRef(role);
  useEffect(() => {
    if (before.current === 'operate' && role === 'edit' && edits && !stays && thisApp() === 'booth')
      toast(isBooth(useSession.getState()) ? MAY_PREPARE_HERE : MAY_PREPARE, 'warn', 20_000);
    before.current = role;
  }, [role, edits, stays]);
  return stays;
}
const MAY_PREPARE = 'Your access now lets you prepare, but not run the service.';
const MAY_PREPARE_HERE =
  'The hub is back, and the current sign-in can prepare, but not run the service. To run it, lock Booth and enter the booth PIN.';

/**
 * The venue PC (the operate role on the full profile) mounts its Shell once every regular page and the operate
 * services have settled (preloaded from main.tsx, in parallel with the session request): its live view and
 * editor then render at once, and the Shell's controller effect installs the operate services synchronously,
 * so the keyboard effect after it finds the surfaces. Until then "Connecting to the hub…". Only the live view or
 * the operate services failing holds it (VENUE_CRITICAL): the error card, whose Try again loads them again and
 * reloads the page when that cannot work (Chromium keeps a failed import; no Shell or output window is mounted
 * yet, so a reload is safe). Any other page that failed is its own page's error. Once open the gate stays open
 * (`useGate`): a failed page's Try again never unmounts the Shell. Every other session mounts its Shell at once.
 */
function OperateGate({
  role,
  layout,
  signedOut = false,
}: {
  role: 'operate' | 'edit';
  layout: Layout;
  signedOut?: boolean;
}) {
  const profile = useProfile(role);
  const operate = role === 'operate' && profile === 'full';
  const s = useGate(REGULAR_FULL, operate, VENUE_CRITICAL);
  if (operate && s.error !== undefined)
    return (
      <div className="center">
        <div className="card col" style={{ width: 380 }}>
          <h2>ordo</h2>
          <div className="banner red" data-gate-error>
            Part of ordo could not be loaded from the hub. Check the connection, then try again.
          </div>
          <button
            type="button"
            onClick={() =>
              void retryOrReload(VENUE_CRITICAL, { reachable: hubAnswers, reload: () => location.reload() })
            }
          >
            {t('shell.retry')}
          </button>
        </div>
      </div>
    );
  if (operate && !s.ready)
    return (
      <div className="center">
        <span className="muted">Connecting to the hub…</span>
      </div>
    );
  return <Shell role={role} layout={layout} signedOut={signedOut} />;
}

function Shell({
  role,
  layout,
  signedOut = false,
}: {
  role: 'operate' | 'edit';
  layout: Layout;
  signedOut?: boolean;
}) {
  const route = useRoute();
  // An edit-profile device (an iPad, or the edit role) builds services but never runs one: its core joins
  // the hub as an editor (no service-cache fill, no fallback authority, no snapshot), and no output
  // windows, program views, keyboard, Stream Deck or MIDI are installed (design/15 "iPad editing").
  const profile = useProfile(role);
  const coreRole = profile === 'edit' ? 'edit' : role;
  // The core worker posts the library once it has tried its IndexedDB copy (and the hub snapshot).
  const attempted = useLibrary((s) => s.attempted);
  const loaded = useLibrary((s) => s.loaded);
  const [timedOut, setTimedOut] = useState(false);
  const ready = attempted || timedOut;
  const fonts = useLibrary((s) => s.data.fonts);
  // Signed out while this PC runs the outputs (the hub refused the session after the fallback took over):
  // the service must stay operable from the keys and surfaces, so the sign-in is a card, not a wall.
  const fallback = useLive((s) => s.authority === 'fallback');
  const liveRunning = useLive((s) => s.state.mode === 'live');
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 3000);
    return () => clearTimeout(t);
  }, []);
  // Global unload guard across every editor, theme, settings page, and in-flight playlist save, regardless of active tab,
  // and for a service that is live on a page that runs it (lib/leaveGuard.ts).
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // What is changed on a phone waits as a draft, and is there again when the page is.
      if (thisIsPhone()) return journalLeaving();
      const pending = hasAnyPendingWork();
      // The demo's service is nobody's Sunday: its visitor leaves without a question.
      const live = coreRole === 'operate' && !DEMO && useLive.getState().state.mode === 'live';
      const ask = asksBeforeLeaving({
        bypass: shouldBypassBeforeUnload(),
        pending,
        live,
        knowingly: takeKnowing(),
      });
      if (!ask) return;
      e.preventDefault();
      if (pending) journalLeaving();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [coreRole]);
  useEffect(saveForOthers, []);
  useEffect(() => {
    const ctl = startController(coreRole);
    const offUpdate = installUpdateGuard(ctl.hub);
    let offCacheCheck: (() => void) | undefined;
    // Loaded before this Shell mounted (OperateGate): installed now, in the order they always were.
    if (coreRole === 'operate') offCacheCheck = OPERATE.get()?.installOperate(ctl);
    return () => {
      offUpdate();
      offCacheCheck?.();
    };
  }, [coreRole]);
  useEffect(() => {
    // The venue PC too: the service files downloaded for offline use live in the Cache API.
    if (!signedOut) void requestPersistentStorage();
  }, [signedOut]);
  // A booth computer locks itself after a time, if one is set (services/lock.ts).
  const lockAfter = useSession((s) => s.me?.boothComputer?.lockAfterMin ?? 0);
  const idleLock = lockAfter > 0 && !signedOut;
  useEffect(() => (idleLock ? installIdleLock() : undefined), [idleLock]);
  // What the venue runs, for the "Live now" chip and the editor lock (GET /live/summary, either PIN).
  useEffect(
    () => (profile === 'edit' && role && !signedOut ? watchVenueLive(role) : undefined),
    [profile, role, signedOut],
  );
  useEffect(() => syncFonts(fonts), [fonts]);
  // The thumbnail worker starts here on the regular layout (the venue PC and the iPad, as before); the compact
  // layout starts it with its first thumbnail (services/thumbs.ts).
  useEffect(() => {
    if (layout === 'regular') thumbs.warm();
  }, [layout]);
  // The bake service (pictures of heavy slides, design/29 section 1.4). Its boot is a lazy chunk of a few kilobytes that
  // only the regular layout fetches (a phone on the compact layout never does; a phone on the regular layout, Request
  // Desktop Website, does, but its boot asks the hub for nothing: bakeBoot's mayReadCaps; test mode fetches it
  // everywhere, for window.__ordo.bake); the boot's gate then lets only a desktop browser with the hub's switch on
  // fetch the service itself, and the service never runs during a service.
  useEffect(() => {
    if (layout !== 'regular' && !testMode()) return;
    let gone = false;
    let off: (() => void) | undefined;
    import('./services/bakeBoot.ts').then(
      (m) => {
        if (!gone && layout === 'regular' && !signedOut) off = m.installBake();
      },
      () => undefined,
    );
    return () => {
      gone = true;
      off?.();
    };
  }, [layout, signedOut]);
  // The thumbnails nobody has made yet (services/thumbFill.ts). Its first look is some time after the page is up.
  useEffect(() => {
    if (layout !== 'regular' || signedOut || thisApp() !== 'booth') return;
    let gone = false;
    let off: (() => void) | undefined;
    import('./services/thumbFill.ts').then(
      (m) => {
        if (!gone) off = m.startThumbFill();
      },
      () => undefined,
    );
    return () => {
      gone = true;
      off?.();
    };
  }, [layout, signedOut]);
  // Booth among the band's devices (services/band.ts), once the page is up.
  useEffect(() => {
    if (layout !== 'regular' || signedOut || thisApp() !== 'booth') return;
    let gone = false;
    let off: (() => void) | undefined;
    import('./services/band.ts').then(
      (m) => {
        if (!gone) off = m.startBand();
      },
      () => undefined,
    );
    return () => {
      gone = true;
      off?.();
    };
  }, [layout, signedOut]);
  // Live keys act on operator screens only; the editor uses arrows, Delete and Ctrl+Z itself. A signed-out
  // operator keeps its keys only while it is the fallback authority (the outputs would otherwise be stuck).
  useEffect(() => {
    const keysOn =
      (!signedOut || fallback) &&
      coreRole === 'operate' &&
      (route.name === 'live' || route.name === 'playlists' || route.name === 'library');
    OPERATE.get()?.surfaces()?.setKeyboard(keysOn);
  }, [coreRole, route.name, signedOut, fallback]);
  // What this route shows (lib/route.ts pageFor): on the compact layout, on a phone (either layout) or in a
  // capped session (design/28 §3.2) a refused route is decided here, before any body, and replaced (its chunk
  // is never requested, history does not grow); on the regular layout a route allowedForRole refuses renders
  // nothing and is pushed to the library, as before.
  const restricted = useRestricted();
  const looks = useSession(looksOnly);
  // Offer to restore persisted drafts once the library has loaded, the page knows the live state, and no live
  // service is running on this PC (`mayPromptRecovery`: a dialog over a running service takes its keys).
  const liveKnown = useLive((s) => s.stateKnown);
  const hubConnected = useLive((s) => s.hubConnected);
  const gate = (): RecoveryGate => {
    const l = useLive.getState();
    return {
      loaded: useLibrary.getState().loaded,
      regular: layout === 'regular',
      restricted,
      signedOut,
      operate: coreRole === 'operate',
      liveRunning: l.state.mode === 'live',
      fallback: l.authority === 'fallback',
      liveKnown: l.stateKnown,
      hubConnected: l.hubConnected,
      waited: timedOut,
    };
  };
  const canPromptRecovery = mayPromptRecovery({
    ...gate(),
    loaded,
    liveRunning,
    fallback,
    liveKnown,
    hubConnected,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the gate reads the stores when it is asked
  useEffect(() => {
    if (canPromptRecovery) void offerDraftRecovery(role, () => mayPromptRecovery(gate()));
  }, [canPromptRecovery, role]);
  // The room was removed while this page was open: the hub knows it no more, and says so when it is asked (state/session.ts).
  const lostRoom = apiRoom() !== undefined && !hubConnected && !fallback && !signedOut;
  useEffect(() => {
    if (!lostRoom) return;
    const t = setInterval(() => void askQuietly(), 5000);
    return () => clearInterval(t);
  }, [lostRoom]);
  const decision = pageFor(route, { role, profile, layout, restricted });
  // The compact layout's frame and views (src/pages.ts PAGES.compact): loaded only on the compact layout, so the
  // venue PC and the iPad's regular layout never fetch them.
  const compact = useChunk(PAGES.compact, layout === 'compact');
  // The compact UI's language on <html lang> (design/28 §6; English in P0); the regular layout keeps index.html's.
  useLayoutEffect(() => {
    if (layout === 'compact') document.documentElement.lang = uiLanguage(navigator.languages);
  }, [layout]);
  const redirect = 'redirect' in decision ? decision : undefined;
  const redirectKey = redirect
    ? `${redirect.replace ? 'replace' : 'push'} ${routeHash(redirect.redirect)}`
    : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key names the redirect
  useLayoutEffect(() => {
    if (redirect?.replace) navigate(redirect.redirect, { replace: true });
  }, [redirectKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key names the redirect
  useEffect(() => {
    if (redirect && !redirect.replace) navigate(redirect.redirect);
  }, [redirectKey]);

  // On the regular layout the page's module loads under "Getting the library…" (preloaded from main.tsx, so it is
  // usually there before the library): the first page appears without a "Loading…" in between.
  const pageChunk =
    decision.page && decision.page !== 'library' && decision.page !== 'view'
      ? (PAGES[decision.page] as Chunk<unknown>)
      : undefined;
  const pageStatus = useChunkStatus(layout === 'regular' && !restricted ? pageChunk : undefined);
  const pageWaits = pageStatus === 'idle' || pageStatus === 'loading';

  if (layout === 'compact') {
    if (compact.status === 'failed')
      return <PageError route="compact" retry={() => void PAGES.compact.load().catch(() => undefined)} />;
    const C = compact.value;
    if (!C)
      return (
        <div className="center muted" data-page-loading>
          {t('shell.loading')}
        </div>
      );
    // pageFor answers only the Library (Presentations, Media), the plans, a presentation's page and previews, all in the
    // compact chunk, and a song's words, which are a chunk of their own.
    let page: React.ReactNode = null;
    if (!ready)
      page = (
        <div className="center muted" data-page-loading>
          {t('shell.loading')}
        </div>
      );
    else if (decision.page === 'library')
      page = decision.props.tab === 'media' ? <C.MediaP0 /> : <C.LibraryP0 />;
    else if (decision.page === 'playlists') page = <C.PlansP0 id={decision.props.id} />;
    else if (decision.page === 'view') page = <C.ViewPage {...decision.props} />;
    // A link to a song's words, for someone who may only read them.
    else if (decision.page === 'words' && looks) page = <C.ViewPage id={decision.props.id} />;
    else if (decision.page === 'words')
      page = <PageHost name="words" chunk={PAGES.words} props={decision.props} key={decision.props.id} />;
    else if (decision.page === 'previews')
      page = <C.PreviewP0 id={decision.props.id} slideId={decision.props.slideId} />;
    return (
      <C.CompactFrame
        role={role}
        route={route}
        profile={profile}
        layout={layout}
        signedOut={signedOut}
        fallback={fallback}
        body={page}
      />
    );
  }

  let body: React.ReactNode = null;
  if (!ready || pageWaits) body = <div className="center muted">{t('shell.loading')}</div>;
  else
    switch (decision.page) {
      case 'live':
        body = <PageHost name="live" chunk={PAGES.live} props={{}} />;
        break;
      case 'library':
        body = <LibraryView tab={decision.props.tab} />;
        break;
      case 'edit':
        body = <PageHost name="edit" chunk={PAGES.edit} props={decision.props} key={decision.props.id} />;
        break;
      case 'playlists':
        body = <PageHost name="playlists" chunk={PAGES.playlists} props={decision.props} />;
        break;
      case 'settings':
        body = <PageHost name="settings" chunk={PAGES.settings} props={{ ...decision.props, profile }} />;
        break;
      case 'setup':
        body = <PageHost name="setup" chunk={PAGES.setup} props={{}} />;
        break;
      case 'previews':
        body = <PageHost name="previews" chunk={PAGES.previews} props={decision.props} />;
        break;
    }
  return (
    <RegularFrame
      role={role}
      route={route}
      profile={profile}
      layout={layout}
      signedOut={signedOut}
      fallback={fallback}
      body={body}
    />
  );
}
