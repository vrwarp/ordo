import { DEMO } from '@ordo/client';
import type { AuthMeRes } from '@ordo/protocol';
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { type AppMode, AppModeContext } from '../components/appMode.ts';
import { ConfirmHost } from '../components/Confirm.tsx';
import { ContextMenuHost } from '../components/ContextMenu.tsx';
import { DemoHost } from '../components/DemoHost.tsx';
import { ErrorBoundary, PageError } from '../components/ErrorBoundary.tsx';
import { Icon } from '../components/Icons.tsx';
import { Menu } from '../components/Menu.tsx';
import { Toasts } from '../components/Toasts.tsx';
import { UpdateFailedScreen, UpdatingOverlay } from '../components/UpdatingScreen.tsx';
import { useWall, WALL } from '../components/useWall.ts';
import { requestPersistentStorage } from '../lib/capabilities.ts';
import { thisIsPhone } from '../lib/layout.ts';
import { watchVenueLive } from '../lib/venueLive.ts';
import { controller, startController } from '../services/controller.ts';
import { syncFonts } from '../services/fonts.ts';
import { resumeShow, useShow, useStillBackgrounds, venueMoves } from '../services/show.ts';
import { thumbs } from '../services/thumbs.ts';
import { installUpdateGuard, useUpdate } from '../services/update.ts';
import { journalLeaving, shouldBypassBeforeUnload } from '../state/draftJournal.ts';
import { useLibrary } from '../state/library.ts';
import { offerDraftRecovery } from '../state/recoveryGate.ts';
import { capOf, refreshSession, roleNow, useSession, watchOtherTabs } from '../state/session.ts';
import { guardedLogout, saveForOthers } from '../state/signOut.ts';
import { hasAnyPendingWork } from '../state/unsaved.ts';
import { AccountButton } from '../views/account/AccountButton.tsx';
import { useArrival } from '../views/auth/arrival.ts';
import { ArrivalOver, ArrivalPage, useMustStay } from '../views/auth/ArrivalHost.tsx';
import { LoginView } from '../views/auth/LoginView.tsx';
import { archiveDeck, copyDeck, newDeck, removeDeck } from './actions.ts';
import { checkBibleOn, useBibleOn } from './bibleOn.ts';
import { shareDeck, useAsk } from './dialogs.ts';
import { downloadItems } from './download.ts';
import { Home } from './Home.tsx';
import { HereShow } from './HereShow.tsx';
import { HubAway } from './HubAway.tsx';
import { useImporting } from './importing.ts';
import { presentItems, startPresenting, stillItem } from './present.ts';
import { type DecksRoute, presentHash, useDecksRoute } from './route.ts';
import { saveAllNow, useUnsavedDecks } from './unsavedDecks.ts';

const EditorView = lazy(() =>
  import('../views/editor/EditorView.tsx').then((m) => ({ default: m.EditorView })),
);
const PhoneEditor = lazy(() => import('./phone/PhoneEditor.tsx'));
const ImportPage = lazy(() => import('./ImportPage.tsx').then((m) => ({ default: m.ImportPage })));
const CopyrightPage = lazy(() => import('./CopyrightPage.tsx').then((m) => ({ default: m.CopyrightPage })));
const ImportHost = lazy(() => import('./ImportHost.tsx').then((m) => ({ default: m.ImportHost })));
const Dialogs = lazy(() => import('./Dialogs.tsx').then((m) => ({ default: m.Dialogs })));
const PeopleHome = lazy(() =>
  import('../views/people/PeopleHome.tsx').then((m) => ({ default: m.PeopleHome })),
);
const PrintPage = lazy(() => import('./PrintPage.tsx').then((m) => ({ default: m.PrintPage })));
const PresenterView = lazy(() => import('./PresenterView.tsx').then((m) => ({ default: m.PresenterView })));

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

function DecksPage() {
  const session = useSession();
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
  if (updateFailed) return <UpdateFailedScreen />;
  // A sign-in link, an invitation or the way back from Google (design/34 §3) comes before the shell mounts.
  if (arrival && !controller()) return <ArrivalPage />;
  if (session.status === 'loading')
    return (
      <Centre>
        <span className="muted">Opening Decks…</span>
      </Centre>
    );
  if (session.status === 'error' && !session.me)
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
          <span>ordo is not set up yet. Open ordo on the booth computer first: it sets the PINs.</span>
        </div>
      </Centre>
    );
  const role = roleNow(session);
  if (role !== 'operate' && role !== 'edit') {
    // The session ended under an open page: it stays as it is, behind the sign-in (SignedOut below).
    if (controller()) return <Shell signedOut />;
    return <LoginView />;
  }
  return <Shell />;
}

function Shell({ signedOut = false }: { signedOut?: boolean }) {
  const asked = useDecksRoute();
  // Without accounts there is no such page, and an unknown address opens the decks.
  const accounts = useSession((s) => !!(s.me?.accounts || s.offlinePerson));
  const route: DecksRoute = asked.name === 'people' && !accounts ? { name: 'home' } : asked;
  const attempted = useLibrary((s) => s.attempted);
  const loaded = useLibrary((s) => s.loaded);
  const fonts = useLibrary((s) => s.data.fonts);
  const showing = useShow((s) => s.deckId);
  const here = useShow((s) => s.where === 'here');
  const importing = useImporting((s) => s.on);
  const asking = useAsk((s) => !!s.ask);
  const [timedOut, setTimedOut] = useState(false);
  const [q, setQ] = useState('');
  const cap = useSession((s) => capOf(s.me));
  const bible = useBibleOn((s) => s.on);
  const phone = thisIsPhone() || cap !== 'full';
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 3000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const ctl = startController('edit');
    const off = installUpdateGuard(ctl.hub);
    resumeShow(ctl);
    return off;
  }, []);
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
    if (!signedOut) void requestPersistentStorage();
  }, [signedOut]);
  useUnsavedDecks(route.name === 'edit' ? route.id : undefined, signedOut || phone);
  // Which decks the service at the church locks (GET /live/summary).
  useEffect(() => (signedOut ? undefined : watchVenueLive('edit')), [signedOut]);
  useEffect(saveForOthers, []);
  useEffect(() => {
    if (!signedOut) void checkBibleOn();
  }, [signedOut]);
  useEffect(() => syncFonts(fonts), [fonts]);
  useEffect(() => thumbs.warm(), []);
  useEffect(() => {
    if (loaded && !signedOut && !phone) void offerDraftRecovery('edit');
  }, [loaded, signedOut, phone]);
  // What `presentItems` reads: the menus that show it are drawn again when either changes.
  const still = useStillBackgrounds((s) => s.on);
  const moves = useLibrary(venueMoves);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `still` and `moves` are read inside `stillItem`
  const mode = useMemo<AppMode>(
    () => ({
      decks: true,
      present: startPresenting,
      presentItems: (id, slideId) => [...presentItems(id, slideId), ...stillItem()],
      downloads: downloadItems,
      share: shareDeck,
      copy: copyDeck,
      remove: (id) => void removeDeck(id),
      archive: (id) => void archiveDeck(id),
      slidesFrom: async (file, tell) => (await import('./slidesFrom.ts')).slidesFrom(file, tell),
      googleSlides: async (copy, tell) => (await import('./googlePaste.ts')).googleSlides(copy, tell),
      file: (p) => [
        { label: 'New deck', onSelect: () => void newDeck('blank', p.folderId) },
        { label: 'Import a deck…', onSelect: () => void (location.hash = '#/import') },
        { label: 'Make a copy', onSelect: () => void copyDeck(p) },
        ...(bible
          ? [{ label: 'Bible copyright', onSelect: () => void (location.hash = '#/copyright') }]
          : []),
      ],
    }),
    [bible, still, moves],
  );

  let body: ReactNode;
  if (!attempted && !timedOut)
    body = (
      <Centre>
        <span className="muted">Loading decks…</span>
      </Centre>
    );
  else if (route.name === 'edit' && phone) body = <PhoneEditor key={route.id} id={route.id} />;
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
  else if (route.name === 'copyright') body = <CopyrightPage />;
  else if (route.name === 'print') body = <PrintPage key={route.id} id={route.id} />;
  else if (route.name === 'present') body = <PresenterView id={route.id} />;
  else if (route.name === 'people') body = <PeopleHome tab={route.tab} />;
  else body = <Home phone={phone} q={q} onSearch={setQ} />;

  const full = route.name === 'edit' || route.name === 'present' || route.name === 'print';
  return (
    <AppModeContext.Provider value={mode}>
      <div className={`app decks at-${route.name}`}>
        {!full && <TopBar route={route} phone={phone} q={q} onSearch={setQ} />}
        {showing && here && <HereShow key={showing} id={showing} />}
        {showing && !here && route.name !== 'present' && (
          <a className="decks-onair" href={presentHash(showing)} data-show-chip>
            ● Presenting now. Go back to your show
          </a>
        )}
        {!signedOut && route.name !== 'present' && route.name !== 'print' && <HubAway />}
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
        {signedOut && <SignedOut showing={!!showing} />}
      </div>
    </AppModeContext.Provider>
  );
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
      ? 'Decks is no longer part of your access. Nothing more is saved. Your show goes on until you end it.'
      : 'Decks is no longer part of your access, so nothing more is saved. Ask an admin if you need it.';
  if (me?.accounts)
    return showing
      ? 'Your sign-in ended. Sign in again to keep saving. Your show goes on until you end it.'
      : 'Your sign-in ended. Sign in again to go on: what was open is still there.';
  return 'Your sign-in ended. Enter the PIN to keep saving; a show keeps running.';
}

function TopBar({
  route,
  phone,
  q,
  onSearch,
}: {
  route: DecksRoute;
  phone: boolean;
  q: string;
  onSearch: (q: string) => void;
}) {
  const [demo, setDemo] = useState(false);
  const person = useSession((s) => s.me?.person ?? s.offlinePerson);
  const accounts = useSession((s) => !!s.me?.accounts);
  // Signed out on a hub with accounts: the card beside the page is the way in, and there is nobody to sign out.
  const nobody = useSession((s) => !!s.me?.accounts && !s.me.role);
  return (
    <header className="decks-top">
      <a className="decks-brand" href="#/">
        <Icon name="slides" size={26} />
        Decks
      </a>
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
          aria-label="Search decks"
          placeholder="Search names and words on slides"
          value={q}
          onChange={(e) => onSearch(e.target.value)}
        />
      )}
      <span className="spacer" />
      {!phone && route.name !== 'import' && route.name !== 'people' && (
        <a className="btn" href="#/import">
          Import
        </a>
      )}
      {person ? (
        <AccountButton name={person.name} small={phone} />
      ) : nobody ? null : (
        <Menu
          label="Account"
          icon="user"
          align="right"
          items={[
            ...(accounts
              ? [{ label: 'Sign in with your account', onSelect: () => void guardedLogout() }]
              : []),
            { label: 'Sign out', onSelect: () => void guardedLogout() },
            {
              label: 'Open ordo for the booth',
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
