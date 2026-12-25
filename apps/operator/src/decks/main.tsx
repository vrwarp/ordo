import { DEMO, ensureDemoHub } from '@ordo/client';
import { createRoot } from 'react-dom/client';
import { applyLayout } from '../lib/layout.ts';
import { installGlobalErrorLog } from '../services/log.ts';
import { finishForgetting } from '../state/copies.ts';
import { startApp } from '../state/session.ts';
import '../styles.css';
import '../views/editor/editorTools.css';
import '../ipad.css';
import '../pro-ui.css';
import './decks.css';
import './look.css';
import { DecksApp } from './App.tsx';
import { sharedLink } from './route.ts';
import { SharedDeck } from './SharedDeck.tsx';

/** Decks' entry (design/31 W1): the second front door of this source tree, beside src/main.tsx (Booth). */
installGlobalErrorLog();
startApp('decks');
// Decks is light or dark as the computer is set; Booth stays dark (look.css).
document.documentElement.classList.add('decks-look');
applyLayout('regular');
// A link to one deck (ADR 0022): its page has no sign-in and nothing of the library.
const link = sharedLink(location.hash);
const mount = async () => {
  // Someone signed out here and the page closed before their copies were gone: they go before anything opens them.
  if (!link) await finishForgetting();
  createRoot(document.getElementById('root')!).render(link ? <SharedDeck {...link} /> : <DecksApp />);
};
// The address decides once which of the two this page is.
window.addEventListener('hashchange', () => {
  const now = sharedLink(location.hash);
  if (now?.id !== link?.id || now?.secret !== link?.secret) location.reload();
});
if (DEMO) {
  void ensureDemoHub('./hub-sw.js', './', { host: true }).then((ok) => {
    if (ok) void mount();
  });
} else {
  if (!link && 'serviceWorker' in navigator && import.meta.env.PROD)
    void navigator.serviceWorker.register('./sw.js?set=decks').catch(() => undefined);
  void mount();
}
