/**
 * The names of the cookies that say who somebody is (design/21). Behind https those of accounts are called `__Host-…`: a
 * browser takes such a cookie from this very host name only, so a page at another name under the venue's domain cannot put
 * its own session, sign-in or key in its place. Over plain http (localhost, the demo) no browser takes one of that name.
 *
 * A PIN's session keeps the name it always had, so nobody at the booth is signed out by an update.
 */
import { COOKIE_SESSION } from '@ordo/protocol';

type Cookies = Record<string, string | undefined>;

export const cookieName = (name: string, https: boolean): string => (https ? `__Host-${name}` : name);

/** A person's session made behind https starts with this: under the old name it opens nothing (no `.` in base64url). */
export const HOST_ONLY = 'h.';

/** The session a request brings: a person's, or a PIN's under the old name. */
export function sessionToken(cookies: Cookies | undefined): string | undefined {
  const own = cookies?.[cookieName(COOKIE_SESSION, true)];
  if (own) return own;
  const plain = cookies?.[COOKIE_SESSION];
  return plain?.startsWith(HOST_ONLY) ? undefined : plain;
}
/** Every session name a request brings, to sign all of it out. */
export const sessionNames = (cookies: Cookies): string[] =>
  [cookieName(COOKIE_SESSION, true), COOKIE_SESSION].filter((n) => cookies[n]);
