/** The musicians' page signs in here, at the same address (design/44 §1), and goes back once somebody is in. */
const KEY = 'ordo.then';
// The tests draw Booth without a browser.
const url = globalThis.location?.href ? new URL(location.href) : undefined;
if (url?.searchParams.get('then') === 'band') {
  sessionStorage.setItem(KEY, 'band');
  url.searchParams.delete('then');
  history.replaceState(null, '', url);
}
export const forBand = (): boolean => globalThis.sessionStorage?.getItem(KEY) === 'band';
export function toBand(): void {
  sessionStorage.removeItem(KEY);
  location.replace('./band/');
}
