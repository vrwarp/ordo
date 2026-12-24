import { DEMO, ensureDemoHub } from '@ordo/client';
import { createRoot } from 'react-dom/client';
import { applyLayout } from '../lib/layout.ts';
import { installGlobalErrorLog } from '../services/log.ts';
import '../styles.css';
import '../ipad.css';
import '../pro-ui.css';
import './decks.css';
import { DecksApp } from './App.tsx';

/** Decks' entry (design/31 W1): the second front door of this source tree, beside src/main.tsx (Booth). */
installGlobalErrorLog();
applyLayout('regular');
const mount = () => createRoot(document.getElementById('root')!).render(<DecksApp />);
if (DEMO) {
  void ensureDemoHub('./hub-sw.js', './', { host: true }).then((ok) => {
    if (ok) mount();
  });
} else {
  if ('serviceWorker' in navigator && import.meta.env.PROD)
    void navigator.serviceWorker.register('./sw.js?set=decks').catch(() => undefined);
  mount();
}
