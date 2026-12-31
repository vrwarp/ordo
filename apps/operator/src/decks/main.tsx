import { DEMO, ensureDemoHub } from '@ordo/client';
import { installHistoryTracker } from '@ordo/client/historyLayers.ts';
import { createRoot } from 'react-dom/client';
import { applyLayout } from '../lib/layout.ts';
import { DECKS_WORKER } from '../services/showPage.ts';
import { installGlobalErrorLog } from '../services/log.ts';
import { finishForgetting } from '../state/copies.ts';
import { startApp } from '../state/session.ts';
import '../styles.css';
import '../views/editor/editorTools.css';
import '../ipad.css';
import '../pro-ui.css';
import './decks.css';
import './look.css';
import { lazy, Suspense } from 'react';
import { DecksApp } from './App.tsx';
import { dropoffLink, isPairHash, sharedLink } from './route.ts';
import { SharedDeck } from './SharedDeck.tsx';

const DropoffPage = lazy(() => import('./guest/DropoffPage.tsx').then((m) => ({ default: m.DropoffPage })));
const PairPresentPage = lazy(() =>
  import('./guest/PairPresentPage.tsx').then((m) => ({ default: m.PairPresentPage })),
);

/** Decks' entry (design/31 W1): the second front door of this source tree, beside src/main.tsx (Booth). */
installGlobalErrorLog();
installHistoryTracker();
startApp('decks');
// Decks is light or dark as the computer is set; Booth stays dark (look.css).
document.documentElement.classList.add('decks-look');
applyLayout('regular');
// A link to one deck (ADR 0022), a drop-off link (B1/B3), or room pairing (B5): no sign-in and nothing of the library.
const link = sharedLink(location.hash);
const dropoff = dropoffLink(location.hash);
const pair = isPairHash(location.hash);
const standalone = !!(link || dropoff || pair);
const mount = async () => {
  // Someone signed out here and the page closed before their copies were gone: they go before anything opens them.
  if (!standalone) await finishForgetting();
  const root = createRoot(document.getElementById('root')!);
  if (link) root.render(<SharedDeck {...link} />);
  else if (dropoff)
    root.render(
      <Suspense
        fallback={
          <div className="center">
            <span className="muted">Opening drop-off…</span>
          </div>
        }
      >
        <DropoffPage {...dropoff} />
      </Suspense>,
    );
  else if (pair)
    root.render(
      <Suspense
        fallback={
          <div className="center">
            <span className="muted">Opening…</span>
          </div>
        }
      >
        <PairPresentPage />
      </Suspense>,
    );
  else root.render(<DecksApp />);
};
// The address decides once which of the standalone pages this is.
window.addEventListener('hashchange', () => {
  const nowLink = sharedLink(location.hash);
  const nowDrop = dropoffLink(location.hash);
  const nowPair = isPairHash(location.hash);
  if (
    nowLink?.id !== link?.id ||
    nowLink?.secret !== link?.secret ||
    nowDrop?.id !== dropoff?.id ||
    nowDrop?.secret !== dropoff?.secret ||
    nowPair !== pair
  ) {
    location.reload();
  }
});
if (DEMO) {
  void ensureDemoHub('./hub-sw.js', './', { host: true }).then((ok) => {
    if (ok) void mount();
  });
} else {
  if (!standalone && 'serviceWorker' in navigator && import.meta.env.PROD)
    void navigator.serviceWorker.register(DECKS_WORKER).catch(() => undefined);
  void mount();
}
