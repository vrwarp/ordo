import { DEMO, ensureDemoHub } from '@ordo/client';
import { installHistoryTracker } from '@ordo/client/historyLayers.ts';
import { watchInstall } from '@ordo/client/install.ts';
import { createRoot } from 'react-dom/client';
import './lib/toBand.ts';
import { App } from './App.tsx';
import { deviceProfile } from './lib/capabilities.ts';
import { applyLayout, startLayout, thisIsPhone } from './lib/layout.ts';
import { preloadFor } from './pages.ts';
import { installGlobalErrorLog } from './services/log.ts';
import { browserSwEnv, registerServiceWorker } from './sw/register.ts';
import { finishForgetting } from './state/copies.ts';
import { startApp } from './state/session.ts';
import './styles.css';
// The editor tools' CSS, right after styles.css (its 0.15.0 place and cascade order).
import './views/editor/editorTools.css';
import './ipad.css';
import './pro-ui.css';
// The compact layout's rules, every one under html[data-layout="compact"] (inert on the venue PC and the iPad).
import './compact.css';

installGlobalErrorLog();
installHistoryTracker();
watchInstall();
startApp('booth');
// The layout class before the session (design/28 §3.1): the sign-in screen is compact from the first paint on
// a phone; the venue PC's document gains nothing (regular removes the attribute).
const layout = startLayout();
applyLayout(layout);
// The pages this device can open, loaded in parallel with the session request (src/pages.ts): every regular page
// (and the operate services on the full profile) on a regular device, so the venue PC's live view and editor open
// as fast as before; nothing of the regular set on a phone or the compact layout.
preloadFor(layout, deviceProfile('operate'), thisIsPhone());

// Someone signed out here and the page closed before their copies were gone: they go before anything opens them.
const start = async (): Promise<void> => {
  await finishForgetting();
  createRoot(document.getElementById('root')!).render(<App />);
};
if (DEMO) {
  // The GitHub Pages demo: the hub sits behind a service worker at the site root (apps/demo); this page starts it.
  void ensureDemoHub('./hub-sw.js', './', { host: true }).then((ok) => {
    if (ok) void start();
  });
} else {
  // The precache set by device class, once (src/sw/register.ts): a phone's after load and idle, every other
  // device's at once, as before.
  if ('serviceWorker' in navigator && import.meta.env.PROD)
    registerServiceWorker(browserSwEnv(thisIsPhone()));
  void start();
}
