import { DEMO } from '@ordo/client';
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useState } from 'react';
import { type AppMode, AppModeContext } from '../components/appMode.ts';
import { ConfirmHost } from '../components/Confirm.tsx';
import { ContextMenuHost } from '../components/ContextMenu.tsx';
import { DemoDialog } from '../components/DemoBanner.tsx';
import { ErrorBoundary, PageError } from '../components/ErrorBoundary.tsx';
import { Icon } from '../components/Icons.tsx';
import { Menu } from '../components/Menu.tsx';
import { Toasts } from '../components/Toasts.tsx';
import { UpdateFailedScreen, UpdatingOverlay } from '../components/UpdatingScreen.tsx';
import { requestPersistentStorage } from '../lib/capabilities.ts';
import { thisIsPhone } from '../lib/layout.ts';
import { watchVenueLive } from '../lib/venueLive.ts';
import { controller, startController } from '../services/controller.ts';
import { syncFonts } from '../services/fonts.ts';
import { resumeShow, useShow } from '../services/show.ts';
import { thumbs } from '../services/thumbs.ts';
import { installUpdateGuard, useUpdate } from '../services/update.ts';
import { shouldBypassBeforeUnload } from '../state/draftJournal.ts';
import { checkStartupDraftRecovery } from '../state/draftRecovery.ts';
import { useLibrary } from '../state/library.ts';
import { capOf, logout, refreshSession, useSession } from '../state/session.ts';
import { hasAnyPendingWork } from '../state/unsaved.ts';
import { LoginView } from '../views/auth/LoginView.tsx';
import { copyDeck, newDeck, removeDeck } from './actions.ts';
import { checkBibleOn, useBibleOn } from './bibleOn.ts';
import { downloadItems } from './download.ts';
import { Home } from './Home.tsx';
import { useImporting } from './importing.ts';
import { PresentHost, startPresenting } from './PresentDialog.tsx';
import { ShareHost, shareDeck } from './ShareDialog.tsx';
import { type DecksRoute, presentHash, useDecksRoute } from './route.ts';

const EditorView = lazy(() =>
  import('../views/editor/EditorView.tsx').then((m) => ({ default: m.EditorView })),
);
const ImportPage = lazy(() => import('./ImportPage.tsx').then((m) => ({ default: m.ImportPage })));
const CopyrightPage = lazy(() => import('./CopyrightPage.tsx').then((m) => ({ default: m.CopyrightPage })));
const ImportHost = lazy(() => import('./ImportHost.tsx').then((m) => ({ default: m.ImportHost })));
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
  const session = useSession();
  const updateFailed = useUpdate((u) => u.phase === 'failed');
  useEffect(() => {
    if (!updateFailed) void refreshSession();
  }, [updateFailed]);
  useEffect(() => {
    if (session.status !== 'error') return;
    const t = setInterval(() => void refreshSession(), 5000);
    return () => clearInterval(t);
  }, [session.status]);
  if (updateFailed) return <UpdateFailedScreen />;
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
  const role = session.me?.role ?? session.offlineRole;
  if (role !== 'operate' && role !== 'edit') {
    // The session ended under a running show: the show and its keys go on, with the sign-in beside them.
    if (controller()) return <Shell signedOut />;
    return <LoginView />;
  }
  return <Shell />;
}

function Shell({ signedOut = false }: { signedOut?: boolean }) {
  const route = useDecksRoute();
  const attempted = useLibrary((s) => s.attempted);
  const loaded = useLibrary((s) => s.loaded);
  const fonts = useLibrary((s) => s.data.fonts);
  const showing = useShow((s) => s.deckId);
  const importing = useImporting((s) => s.on);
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
      if (!shouldBypassBeforeUnload() && hasAnyPendingWork()) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
  useEffect(() => {
    if (!signedOut) void requestPersistentStorage();
  }, [signedOut]);
  // Which decks the service at the church locks (GET /live/summary).
  useEffect(() => (signedOut ? undefined : watchVenueLive('edit')), [signedOut]);
  useEffect(() => {
    if (!signedOut) void checkBibleOn();
  }, [signedOut]);
  useEffect(() => syncFonts(fonts), [fonts]);
  useEffect(() => thumbs.warm(), []);
  useEffect(() => {
    if (loaded && !signedOut && !phone) void checkStartupDraftRecovery('edit');
  }, [loaded, signedOut, phone]);
  const mode = useMemo<AppMode>(
    () => ({
      decks: true,
      present: startPresenting,
      downloads: downloadItems,
      share: shareDeck,
      remove: (id) => void removeDeck(id),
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
    [bible],
  );

  let body: ReactNode;
  if (!attempted && !timedOut)
    body = (
      <Centre>
        <span className="muted">Loading decks…</span>
      </Centre>
    );
  else if (route.name === 'edit' && phone)
    body = (
      <Centre>
        <div className="card col" style={{ maxWidth: 380 }}>
          <b>Editing needs a computer or a tablet</b>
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
  else body = <Home phone={phone} q={q} />;

  const full = route.name === 'edit' || route.name === 'present' || route.name === 'print';
  return (
    <AppModeContext.Provider value={mode}>
      <div className={`app decks at-${route.name}`}>
        {!full && <TopBar route={route} phone={phone} q={q} onSearch={setQ} />}
        {showing && route.name !== 'present' && (
          <a className="decks-onair" href={presentHash(showing)} data-show-chip>
            ● Presenting now. Go back to your show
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
        <ConfirmHost />
        <ContextMenuHost />
        <PresentHost />
        <ShareHost />
        {importing && !signedOut && (
          <ErrorBoundary name="decks imports" fallback={() => null}>
            <Suspense fallback={null}>
              <ImportHost />
            </Suspense>
          </ErrorBoundary>
        )}
        <UpdatingOverlay />
        {signedOut && (
          <div className="signin-overlay nonmodal" data-session-expired>
            <div className="banner">
              Your sign-in ended. Enter the PIN to keep saving; a show keeps running.
            </div>
            <LoginView autoFocus={false} />
          </div>
        )}
      </div>
    </AppModeContext.Provider>
  );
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
      {demo && <DemoDialog onClose={() => setDemo(false)} />}
      {route.name === 'import' ? (
        <span className="muted">Import</span>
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
      {!phone && route.name !== 'import' && (
        <a className="btn" href="#/import">
          Import
        </a>
      )}
      <Menu
        label="Account"
        icon="user"
        align="right"
        items={[
          { label: 'Sign out', onSelect: () => void logout() },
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
    </header>
  );
}
