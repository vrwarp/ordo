import { THEN } from './route.ts';

/** The musicians' page signs in here, at the same address (design/44 §1), and goes back once somebody is in. */
// The tests draw Booth without a browser.
const url = globalThis.location?.href ? new URL(location.href) : undefined;
if (url?.searchParams.get('then') === 'band') {
  sessionStorage.setItem(THEN, 'band');
  url.searchParams.delete('then');
  history.replaceState(null, '', url);
}
export function toBand(): void {
  sessionStorage.removeItem(THEN);
  location.replace('./band/');
}
