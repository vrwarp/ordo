/**
 * d/svc deepen 2 (hub `BENCH_PAGE_ON`): the hub's bench page ("Measure this computer", design/14 "Measuring on venue
 * machines"). The Diagnostics page links to it only when the hub serves it: with the switch off the path is no route of
 * its own (the static apps answer it), so the page asks for the page's stylesheet, which only the bench page serves as
 * CSS. No protocol field: an older or newer hub answers the same question the same way.
 */
export const BENCH_PAGE_URL = '/bench/venue';

/** Whether this hub serves the bench page (its stylesheet comes back as CSS); false on any error. */
export async function benchPageServed(
  get: (url: string) => Promise<Response> = (url) =>
    fetch(url, { method: 'HEAD', credentials: 'same-origin', cache: 'no-store' }),
): Promise<boolean> {
  try {
    const r = await get(`${BENCH_PAGE_URL}.css`);
    return r.ok && /^text\/css\b/.test(r.headers.get('content-type') ?? '');
  } catch {
    return false;
  }
}
