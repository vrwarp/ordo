import { createRoot } from 'react-dom/client';
import { App, PLACE } from './App.tsx';
import { get, note, report } from './journal.ts';
import { lookAtStart, wokeAnew } from './tests-solo.tsx';
import './styles.css';

wokeAnew();
// The Home Screen opens the first page: go back to where this iPad was.
if (!location.hash) {
  const place = get<string>(PLACE);
  if (place) history.replaceState(null, '', `${location.search}#${place}`);
}
if (new URLSearchParams(location.search).get('from') === 'notification')
  note('Opened by touching a notification');
createRoot(document.getElementById('root')!).render(<App />);
requestAnimationFrame(() => void lookAtStart(performance.now()));

if ('serviceWorker' in navigator && import.meta.env.PROD)
  navigator.serviceWorker
    .register('./sw.js')
    .catch((e) => report('offline', 'no', `The page could not be stored: ${String(e)}`));
navigator.serviceWorker?.addEventListener(
  'message',
  (e) => e.data === 'notification' && note('A notification was touched'),
);
