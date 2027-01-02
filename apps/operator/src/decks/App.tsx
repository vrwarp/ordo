import { DEMO, setLocalTransport } from '@ordo/client';
import { isTemplate } from '@ordo/domain';
import type { AuthMeRes } from '@ordo/protocol';
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type AppMode, AppModeContext } from '../components/appMode.ts';
import { ConfirmHost, confirmDialog } from '../components/Confirm.tsx';
import { ContextMenuHost } from '../components/ContextMenu.tsx';
import { DemoHost } from '../components/DemoHost.tsx';
import { ErrorBoundary, PageError } from '../components/ErrorBoundary.tsx';
import { Icon } from '../components/Icons.tsx';
import { installThisApp, useCanInstall } from '../components/InstallApp.tsx';
import { Menu } from '../components/Menu.tsx';
import { Toasts } from '../components/Toasts.tsx';
import { UpdateFailedScreen, UpdatingOverlay } from '../components/UpdatingScreen.tsx';
import { useWall, WALL } from '../components/useWall.ts';
import { requestPersistentStorage } from '../lib/capabilities.ts';
import { thisIsPhone } from '../lib/layout.ts';
import { watchVenueLive } from '../lib/venueLive.ts';
import { controller, startController, stopController } from '../services/controller.ts';
import { clearDocumentFonts, syncFonts } from '../services/fonts.ts';
import { resumeTv, warmTv } from '../services/castShow.ts';
import { resumePair } from '../services/pairShow.ts';
import { endShow, resumeShow, useShow, useStillBackgrounds, venueMoves } from '../services/show.ts';
import { thumbs } from '../services/thumbs.ts';
import { installUpdateGuard, useUpdate } from '../services/update.ts';
import { journalLeaving, setDraftScope, shouldBypassBeforeUnload } from '../state/draftJournal.ts';
import { askWhenSavesDiffer } from '../state/hubSaid.ts';
import { useLive } from '../state/live.ts';
import { useLibrary } from '../state/library.ts';
import { offerDraftRecovery, resetDraftRecovery } from '../state/recoveryGate.ts';
import { capOf, GUEST_SCOPE, refreshSession, roleNow, useSession, watchOtherTabs } from '../state/session.ts';
import { guardedLogout, saveForOthers } from '../state/signOut.ts';
import { toast } from '../state/toasts.ts';
import { hasAnyPendingWork } from '../state/unsaved.ts';
import { AccountButton } from '../views/account/AccountButton.tsx';
import { useArrival } from '../views/auth/arrival.ts';
import { ArrivalOver, ArrivalPage, useMustStay } from '../views/auth/ArrivalHost.tsx';
import { LoginView } from '../views/auth/LoginView.tsx';
import { archiveDeck, copyDeck, newDeck, removeDeck } from './actions.ts';
import { checkBibleOn, useBibleOn } from './bibleOn.ts';
import { ask, shareDeck, useAsk } from './dialogs.ts';
import { downloadItems } from './download.ts';
import { useGuestMode } from './guest/guestMode.ts';
import { Home } from './Home.tsx';
import { HereShow } from './HereShow.tsx';
import { HubAway, PhoneHubAway } from './HubAway.tsx';
import { homeListsNow, landing } from './homeStore.ts';
import { importFiles, useImporting } from './importing.ts';
import { keepItems, useShowPageKept } from './keep.ts';
import {
  ClaimDialog,
  CopyrightPage,
  Dialogs,
  DropoffInbox,
  EditorView,
  ImportHost,
  ImportPage,
  PairDialog,
  PeopleHome,
  PhoneEditor,
  PracticePage,
  PresenterView,
  PrintPage,
  TemplatesPage,
} from './pages.tsx';
import { openPractice, restorePractice } from './practice.ts';
import { phonePresentItems, presentItems, startPresenting, stillItem } from './present.ts';
import { type DecksRoute, practiceHash, presentHash, useDecksRoute } from './route.ts';
import { noteOpened, opensOnLayouts, startFrom, whoUses } from './templates.ts';
import { dropUntouched, holdStarted, keepStarted } from './untouched.ts';
import { saveAllNow, useUnsavedDecks } from './unsavedDecks.ts';

// What a deck looks like is kept on the hub for everyone (services/thumbStore.ts).
thumbs.keepWith(() => import('../services/thumbStore.ts').then((m) => m.createThumbStore()));

function Centre(props: { children: ReactNode }) {
  return <div className="center">{props.children}</div>;
}

/**
 * Decks (design/31): a deck's home, its editor and its presenter view. It signs in with the hub's PINs, joins the
 * hub as an editor whatever PIN was used, and runs shows on this computer (ADR 0021).
 */
export function DecksApp() {
  return (
    <>
      <DecksPage />
      <ArrivalOver />
    </>
  );
}

async function teardownGuest(clearStorage: boolean): Promise<void> {
  const ctl = controller();
  if (ctl?.guest) {
    endShow(ctl);
    stopController();
  }
  setLocalTransport(undefined);
  thumbs.configure({ cacheName: 'ordo-files', guest: false });
  clearDocumentFonts();
  resetDraftRecovery();
  setDraftScope('');
  if (clearStorage) {
    const { clearGuestData } = await import('./guest/store.ts');
    await clearGuestData();
    toast('Guest decks cleared from this browser.', 'ok');
  } else {
    const { revokeAllGuestBlobUrls } = await import('./guest/store.ts');
    revokeAllGuestBlobUrls();
  }
  useGuestMode.getState().exit();
}

function GuestBoot() {
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState<string>();
  const exitGuest = useCallback((clear = false) => {
    void teardownGuest(clear);
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [{ createGuestTransport }, { GUEST_FILES_CACHE }] = await Promise.all([
          import('./guest/backend.ts'),
          import('./guest/store.ts'),
        ]);
        const { transport, snapshot } = await createGuestTransport();
        if (!alive) return;
        setLocalTransport(transport);
        setDraftScope(GUEST_SCOPE);
        resetDraftRecovery();
        thumbs.configure({ cacheName: GUEST_FILES_CACHE, guest: true });
        const ctl = startController('edit', { guest: true });
        const snap = await snapshot();
        if (!alive) return;
        ctl.core.seedLibrary(snap);
        setReady(true);
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (err)
    return (
      <Centre>
        <div className="card col" style={{ width: 380 }}>
          <h2>Guest Decks</h2>
          <div className="banner red">{err}</div>
          <button type="button" onClick={() => exitGuest(false)}>
            Back to sign in
          </button>
        </div>
      </Centre>
    );
  if (!ready)
    return (
      <Centre>
        <span className="muted">Opening Guest Decks…</span>
      </Centre>
    );
  return <Shell guest onExitGuest={exitGuest} />;
}

function DecksPage() {
  const session = useSession();
  const guest = useGuestMode((s) => s.active);
  const enterGuest = useGuestMode((s) => s.enter);
  const updateFailed = useUpdate((u) => u.phase === 'failed');
  const arrival = useArrival((s) => !!s.now);
  useEffect(() => {
    if (!updateFailed) void refreshSession();
  }, [updateFailed]);
  // Another tab of this browser signs out, or somebody else in.
  useEffect(watchOtherTabs, []);
  useEffect(() => {
    if (session.status !== 'error') return;
    const t = setInterval(() => void refreshSession(), 5000);
    return () => clearInterval(t);
  }, [session.status]);
  // If an admin disabled Guest Decks while a guest tab reloaded, exit cleanly back to LoginView
  // (only once /auth/me answered `ready`, so offline reloads keep running).
  useEffect(() => {
    if (guest && session.status === 'ready' && session.me?.guestDecks !== true) {
      void teardownGuest(false);
    }
  }, [guest, session.status, session.me?.guestDecks]);

  if (updateFailed) return <UpdateFailedScreen />;
  // A sign-in link, an invitation or the way back from Google (design/34 §3) comes before the shell mounts.
  if (arrival && !controller()) return <ArrivalPage />;
  if (session.status === 'loading' && !guest)
    return (
      <Centre>
        <span className="muted">Opening Decks…</span>
      </Centre>
    );
  if (session.status === 'error' && !session.me && !guest)
    return (
      <Centre>
        <div className="card col" style={{ width: 380 }}>
          <h2>Decks</h2>
          <div className="banner red">{session.error}</div>
          <button type="button" onClick={() => void refreshSession()}>
            Try again
          </button>
        </div>
      </Centre>
    );
  if (session.me?.setupRequired)
    return (
      <Centre>
        <div className="card col" style={{ width: 380 }}>
          <h2>Decks</h2>
          <span>ordo isn’t set up yet. Open ordo on the booth computer first to set the PINs.</span>
        </div>
      </Centre>
    );
  const role = roleNow(session);
  if (role !== 'operate' && role !== 'edit') {
    if (guest && (session.status !== 'ready' || session.me?.guestDecks === true)) {
      return <GuestBoot />;
    }
    // The session ended under an open page: it stays as it is, behind the sign-in (SignedOut below).
    if (controller() && !controller()?.guest) return <Shell signedOut />;
    return (
      <LoginView
        onGuest={session.me?.guestDecks ? enterGuest : undefined}
        onPair={() => {
          location.hash = '#/pair';
        }}
      />
    );
  }
  return <Shell />;
}

function Shell({
  signedOut = false,
  guest = false,
  onExitGuest,
}: {
  signedOut?: boolean;
  guest?: boolean;
  onExitGuest?: (clear?: boolean) => void;
}) {
  const asked = useDecksRoute();
  // Without accounts (or in Guest Mode) there is no people page, and an unknown address opens the decks.
  const accounts = useSession((s) => !guest && !!(s.me?.accounts || s.offlinePerson));
  const route: DecksRoute =
    (asked.name === 'people' && !accounts) || (asked.name === 'templates' && guest)
      ? { name: 'home' }
      : asked;
  const attempted = useLibrary((s) => s.attempted);
  const loaded = useLibrary((s) => s.loaded);
  const fonts = useLibrary((s) => s.data.fonts);
  const showing = useShow((s) => s.deckId);
  const here = useShow((s) => s.where === 'here');
  const practicing = useShow((s) => s.where === 'practice');
  const importing = useImporting((s) => s.on);
  // A guest has ordo's own templates to look at, and no other window.
  const asking = useAsk((s) => !!s.ask && (!guest || s.ask.do === 'look'));
  const [timedOut, setTimedOut] = useState(false);
  const [q, setQ] = useState('');
  const [dropoffOpen, setDropoffOpen] = useState(false);
  const [pairTarget, setPairTarget] = useState<{ id: string; slideId?: string }>();
  // It is about the deck on the page it was opened from, also while it is still being loaded.
  useEffect(() => {
    const close = () => setPairTarget(undefined);
    window.addEventListener('hashchange', close);
    return () => window.removeEventListener('hashchange', close);
  }, []);
  const cap = useSession((s) => (guest ? 'full' : capOf(s.me)));
  const bible = useBibleOn((s) => s.on);
  const phone = thisIsPhone() || cap !== 'full';
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 3000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const ctl = startController('edit', { guest });
    const off = guest ? undefined : installUpdateGuard(ctl.hub);
    resumeShow(ctl);
    resumeTv(ctl);
    resumePair(ctl);
    restorePractice();
    return off;
  }, [guest]);
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (shouldBypassBeforeUnload() || !hasAnyPendingWork()) return;
      // On a phone a change is a draft that waits for Done: nothing is lost, and nothing goes into the deck by leaving.
      if (phone) return journalLeaving();
      e.preventDefault();
      // By the time the browser's question is answered it is usually on the hub, and if not, on this computer.
      journalLeaving();
      saveAllNow();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [phone]);
  useEffect(() => {
    if (!signedOut && !guest) void requestPersistentStorage();
  }, [signedOut, guest]);
  useUnsavedDecks(route.name === 'edit' ? route.id : undefined, signedOut || phone);
  useUntouched(route, signedOut);
  // What is searched for among the decks is not what is searched for among the templates.
  const searched = route.name === 'templates' ? 'templates' : 'decks';
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page
  useEffect(() => setQ(''), [searched]);
  // Which decks the service at the church locks (GET /live/summary).
  useEffect(() => (signedOut || guest ? undefined : watchVenueLive('edit')), [signedOut, guest]);
  useEffect(() => (guest ? undefined : saveForOthers()), [guest]);
  useEffect(() => (guest ? undefined : askWhenSavesDiffer(() => controller()?.core.hubAsk())), [guest]);
  useEffect(() => {
    if (!signedOut) void checkBibleOn();
  }, [signedOut]);
  useEffect(() => syncFonts(fonts), [fonts]);
  useEffect(() => thumbs.warm(), []);
  useEffect(() => {
    if (loaded && !signedOut && !phone) void offerDraftRecovery('edit');
  }, [loaded, signedOut, phone]);
  const cast = useSession((s) => s.me?.cast);
  useEffect(() => {
    if (cast && !signedOut && !guest) warmTv();
  }, [cast, signedOut, guest]);
  // What `presentItems` reads: the menus that show it are drawn again when either changes.
  const still = useStillBackgrounds((s) => s.on);
  const moves = useLibrary(venueMoves);
  const pairDeck = useLibrary((s) =>
    pairTarget ? s.data.presentations.find((p) => p.id === pairTarget.id) : undefined,
  );
  const kept = useLive((s) => Object.keys(s.kept).join());
  useShowPageKept(!guest && !signedOut && !!kept);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `still`, `moves` and `kept` are read inside `stillItem` and `keepItems`, `cast` inside `presentItems`
  const mode = useMemo<AppMode>(() => {
    const openPair = guest
      ? undefined
      : (id: string, slideId?: string) => {
          keepStarted(id);
          setPairTarget({ id, slideId });
        };
    return {
      decks: true,
      present: startPresenting,
      pair: openPair,
      presentItems: (id, slideId) => [...presentItems(id, slideId, openPair, openPractice), ...stillItem()],
      phonePresentItems: (id, slideId) => phonePresentItems(id, slideId, openPair),
      ...(guest ? {} : { keep: keepItems }),
      downloads: downloadItems,
      ...(guest ? {} : { share: shareDeck }),
      copy: copyDeck,
      remove: (id) => void removeDeck(id),
      archive: (id) => void archiveDeck(id),
      slidesFrom: async (file, tell) => (await import('./slidesFrom.ts')).slidesFrom(file, tell),
      importNew: (files, p) => importFiles(files, landing(homeListsNow(), p.folderId)),
      ...(guest
        ? {}
        : {
            template: {
              use: (p) => startFrom(p),
              saveAs: (id) => ask({ do: 'template', id }),
              opened: (p) => {
                noteOpened(p);
                return opensOnLayouts(p.id);
              },
              others: whoUses,
            },
          }),
      file: (p, onImport) => [
        {
          label: 'New deck',
          onSelect: () => void newDeck('blank', p.folderId),
        },
        {
          label: 'Import a deck…',
          onSelect: onImport,
        },
        ...(isTemplate(p) ? [] : [{ label: 'Make a copy', onSelect: () => void copyDeck(p) }]),
        ...(guest || p.kind === 'song'
          ? []
          : [
              ...(isTemplate(p) ? [{ label: 'Use template', onSelect: () => void startFrom(p) }] : []),
              {
                label: isTemplate(p) ? 'Save as new template…' : 'Save as template…',
                onSelect: () => ask({ do: 'template', id: p.id }),
              },
            ]),
        ...(bible
          ? [
              {
                label: 'Bible copyright',
                onSelect: () => void (location.hash = '#/copyright'),
              },
            ]
          : []),
      ],
    };
  }, [bible, still, moves, kept, guest, cast]);

  // The phone's editor fills the screen, over what the page says: it takes the line about the hub in.
  const waiting = !attempted && !timedOut;
  const phoneEditor = !waiting && route.name === 'edit' && phone;
  const hubAway = !signedOut && !guest && <PhoneHubAway id={route.name === 'edit' ? route.id : undefined} />;
  let body: ReactNode;
  if (waiting)
    body = (
      <Centre>
        <span className="muted">Loading decks…</span>
      </Centre>
    );
  else if (phoneEditor) body = <PhoneEditor key={route.id} id={route.id} notice={hubAway} />;
  else if (route.name === 'people' && phone)
    body = (
      <Centre>
        <div className="card col" style={{ maxWidth: 380 }}>
          <b>People and teams need a computer or a tablet</b>
          <a className="btn" href="#/">
            Back to decks
          </a>
        </div>
      </Centre>
    );
  else if (route.name === 'edit') body = <EditorView key={route.id} id={route.id} />;
  else if (route.name === 'import') body = <ImportPage />;
  else if (route.name === 'templates') body = <TemplatesPage q={q} phone={phone} />;
  else if (route.name === 'copyright') body = <CopyrightPage />;
  else if (route.name === 'print') body = <PrintPage key={route.id} id={route.id} />;
  else if (route.name === 'present') body = <PresenterView id={route.id} />;
  else if (route.name === 'practice') body = <PracticePage key={route.id} id={route.id} />;
  else if (route.name === 'people') body = <PeopleHome tab={route.tab} />;
  else body = <Home phone={phone} q={q} onSearch={setQ} guest={guest} />;

  const full =
    route.name === 'edit' || route.name === 'present' || route.name === 'practice' || route.name === 'print';
  return (
    <AppModeContext.Provider value={mode}>
      <div className={`app decks at-${route.name}`} data-guest-mode={guest ? '1' : undefined}>
        {!full && (
          <TopBar
            route={route}
            phone={phone}
            q={q}
            onSearch={setQ}
            guest={guest}
            signedOut={signedOut}
            onExitGuest={onExitGuest}
            onDropoff={!guest && !phone ? () => setDropoffOpen(true) : undefined}
          />
        )}
        {showing && here && <HereShow key={showing} id={showing} />}
        {showing && practicing && route.name !== 'practice' && route.name !== 'present' && (
          <a className="decks-onair practicing" href={practiceHash(showing)} data-show-chip>
            Practice is still running. Go back to it
          </a>
        )}
        {showing && !here && !practicing && route.name !== 'present' && (
          <a className="decks-onair" href={presentHash(showing)} data-show-chip>
            ● Presenting now. Return to presenter view
          </a>
        )}
        <div className="page">
          <ErrorBoundary
            key={route.name}
            name={`decks ${route.name}`}
            resetKey={JSON.stringify(route)}
            fallback={(retry) => <PageError route={route.name} retry={retry} />}
          >
            <Suspense
              fallback={
                <Centre>
                  <span className="muted">Opening…</span>
                </Centre>
              }
            >
              {body}
            </Suspense>
          </ErrorBoundary>
        </div>
        <Toasts all />
        {/* Before the questions: one that the Share window asks lies over it. */}
        {asking && (
          <ErrorBoundary name="decks dialogs" fallback={() => null}>
            <Suspense fallback={null}>
              <Dialogs />
            </Suspense>
          </ErrorBoundary>
        )}
        {!guest && !signedOut && loaded && (
          <ErrorBoundary name="claim guest decks" fallback={() => null}>
            <Suspense fallback={null}>
              <ClaimDialog />
            </Suspense>
          </ErrorBoundary>
        )}
        {dropoffOpen && !guest && (
          <ErrorBoundary name="guest dropoff inbox" fallback={() => null}>
            <Suspense fallback={null}>
              <DropoffInbox onClose={() => setDropoffOpen(false)} />
            </Suspense>
          </ErrorBoundary>
        )}
        {pairDeck && !guest && (
          <ErrorBoundary name="room pairing dialog" fallback={() => null}>
            <Suspense fallback={null}>
              <PairDialog
                deckId={pairDeck.id}
                deckTitle={pairDeck.title}
                slideId={pairTarget?.slideId}
                onClose={() => setPairTarget(undefined)}
              />
            </Suspense>
          </ErrorBoundary>
        )}
        <ConfirmHost />
        <ContextMenuHost />
        {importing && !signedOut && (
          <ErrorBoundary name="decks imports" fallback={() => null}>
            <Suspense fallback={null}>
              <ImportHost />
            </Suspense>
          </ErrorBoundary>
        )}
        <UpdatingOverlay />
        {signedOut && !guest && <SignedOut showing={!!showing} />}
      </div>
    </AppModeContext.Provider>
  );
}

/** A deck that was started and left as it was is not kept (design/50 §4.1); one that was shown, practiced or printed is. */
function useUntouched(route: DecksRoute, signedOut: boolean): void {
  const open = 'id' in route ? route.id : undefined;
  const used = open !== undefined && route.name !== 'edit';
  const ready = useLibrary((s) => s.loaded) && !signedOut;
  const connected = useLive((s) => s.hubConnected);
  useEffect(() => {
    if (open === undefined) return;
    if (used) keepStarted(open);
    return holdStarted(open);
  }, [open, used]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a hub that is back is asked again
  useEffect(() => {
    if (ready) dropUntouched(open);
  }, [open, ready, connected]);
}

/**
 * Over a page whose sign-in ended: on a hub with accounts it is somebody's own, so it is covered whole until they, or
 * somebody else, sign in (design/34 §3.3). What they had typed waits behind it. While a show runs it is a card in the
 * corner: the show and its keys go on.
 */
function SignedOut({ showing }: { showing: boolean }) {
  const me = useSession((s) => s.me);
  const stay = useMustStay(showing);
  const wall = !showing && !!me?.accounts;
  const box = useRef<HTMLDivElement>(null);
  useWall(box, wall);
  return (
    // The card is above the bar with a show's own buttons, so it can still be ended.
    <div
      ref={box}
      className={wall ? 'signin-overlay' : 'signin-overlay nonmodal'}
      data-session-expired
      style={showing ? { bottom: 88 } : undefined}
      {...(wall ? WALL : {})}
    >
      <div className="banner">{endedText(me, showing)}</div>
      <LoginView autoFocus={wall} over={stay} />
    </div>
  );
}

function endedText(me: AuthMeRes | undefined, showing: boolean): string {
  if (me?.person)
    return showing
      ? 'You no longer have access to Decks, so further changes won’t be saved. Your presentation will continue until you end it.'
      : 'You no longer have access to Decks, so further changes won’t be saved. Ask an admin if you need access.';
  if (me?.accounts)
    return showing
      ? 'Your session ended. Sign in again to keep saving. Your presentation will continue until you end it.'
      : 'Your session ended. Sign in again to continue; what you had open is still here.';
  return 'Your session ended. Enter the PIN to keep saving; your presentation will keep running.';
}

function TopBar({
  route,
  phone,
  q,
  onSearch,
  guest = false,
  signedOut,
  onExitGuest,
  onDropoff,
}: {
  route: DecksRoute;
  phone: boolean;
  q: string;
  onSearch: (q: string) => void;
  guest?: boolean;
  signedOut: boolean;
  onExitGuest?: (clear?: boolean) => void;
  onDropoff?: () => void;
}) {
  const [demo, setDemo] = useState(false);
  const person = useSession((s) => (guest ? undefined : (s.me?.person ?? s.offlinePerson)));
  const accounts = useSession((s) => !guest && !!s.me?.accounts);
  const canInstall = useCanInstall();
  // Signed out on a hub with accounts: the card beside the page is the way in, and there is nobody to sign out.
  const nobody = useSession((s) => !guest && !!s.me?.accounts && !s.me.role);
  const askClearGuest = async () => {
    const ok = await confirmDialog(
      'Clear guest data?',
      'This deletes all local guest decks, uploaded media, and drafts from this browser.',
      'Clear guest data',
      true,
    );
    if (ok) onExitGuest?.(true);
  };
  return (
    <header className="decks-top">
      <a className="decks-brand" href="#/">
        <Icon name="slides" size={26} />
        Decks
      </a>
      {guest && (
        <span
          className="badge"
          data-guest-banner
          title="Saved only in this browser. Browser storage may be cleared; export .ordo to keep a copy."
          style={{
            fontSize: 12,
            padding: '2px 8px',
            borderRadius: 999,
            background: 'var(--warn-bg, rgba(245, 158, 11, 0.16))',
            color: 'var(--warn-fg, #b45309)',
            whiteSpace: 'nowrap',
          }}
        >
          Guest mode · Saved only in this browser
        </span>
      )}
      {DEMO && (
        <button
          type="button"
          className="demo-badge-btn"
          onClick={() => setDemo(true)}
          aria-label="About ordo demo"
        >
          demo
        </button>
      )}
      {demo && <DemoHost onClose={() => setDemo(false)} />}
      {route.name === 'import' || route.name === 'people' ? (
        <span className="muted">{route.name === 'import' ? 'Import' : 'People and teams'}</span>
      ) : route.name === 'copyright' ? null : (
        <input
          type="search"
          className="decks-search"
          aria-label={route.name === 'templates' ? 'Search templates' : 'Search decks'}
          placeholder="Search names and words on slides"
          value={q}
          onChange={(e) => onSearch(e.target.value)}
        />
      )}
      <span className="spacer">{!guest && !signedOut && <HubAway phone={phone} />}</span>
      {onDropoff && route.name !== 'import' && route.name !== 'people' && (
        <button type="button" className="ghost" data-dropoff-open onClick={onDropoff}>
          Drop-off
        </button>
      )}
      {!phone && route.name !== 'import' && route.name !== 'people' && (
        <a className="btn" href="#/import">
          Import
        </a>
      )}
      {guest ? (
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="ghost small" data-guest-clear onClick={() => void askClearGuest()}>
            Clear guest data
          </button>
          <button
            type="button"
            className="primary small"
            data-guest-signin
            onClick={() => onExitGuest?.(false)}
          >
            Sign in
          </button>
        </div>
      ) : person ? (
        <AccountButton name={person.name} small={phone} />
      ) : nobody ? null : (
        <Menu
          label="Account"
          icon="user"
          align="right"
          items={[
            ...(accounts
              ? [
                  {
                    label: 'Sign in with your account',
                    onSelect: () => void guardedLogout(),
                  },
                ]
              : []),
            ...(canInstall ? [{ label: 'Install Decks on this device', onSelect: installThisApp }] : []),
            { label: 'Sign out', onSelect: () => void guardedLogout() },
            {
              label: 'Open ordo Booth',
              onSelect: () => {
                const h = location.hostname;
                if (h.startsWith('decks.'))
                  location.href = `${location.protocol}//op.${h.slice(6)}:${location.port}/`;
                else location.href = DEMO ? `./${location.search}` : '/';
              },
            },
          ]}
        />
      )}
    </header>
  );
}
