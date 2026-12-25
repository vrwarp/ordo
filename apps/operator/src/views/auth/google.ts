import { ACCOUNT_ROUTES, API_PREFIX, type AuthMeRes, type OrdoApp } from '@ordo/protocol';
import { hubGrants, thisApp } from '../../state/session.ts';

/*
 * On the way to Google. Apart from links.ts, which other pages use too: a small module that several lazy pages share is
 * built into the first load (vite.config.ts experimentalMinChunkSize), so only what they share is in it.
 */

/** What every sign-in of a person asks for: a phone gets the narrower session (design/28 §3.2). */
export function signInWith(
  me: AuthMeRes | undefined,
  o: { keep: boolean; phone: boolean; app?: OrdoApp },
): { app: OrdoApp; keep: boolean; cap?: 'light' } {
  return {
    app: o.app ?? thisApp(),
    keep: o.keep,
    ...(o.phone && hubGrants(me, 'light') ? { cap: 'light' as const } : {}),
  };
}

/** "Continue with Google": an address the browser opens, no script of Google's and no pop-up. */
export function googleHref(o: { app: OrdoApp; keep: boolean; cap?: 'light' }): string {
  const q = new URLSearchParams({
    app: o.app,
    ...(o.keep ? { keep: '1' } : {}),
    ...(o.cap ? { cap: o.cap } : {}),
  });
  return `${API_PREFIX}${ACCOUNT_ROUTES.googleStart}?${q}`;
}

/**
 * The browser inside another app, where Google refuses to sign anyone in. A guess from the name it gives itself, so the
 * page only says what to do and takes nothing away.
 */
export function inAppBrowser(
  ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
): boolean {
  return /FBAN|FBAV|FB_IAB|MessengerForiOS|Instagram|MicroMessenger|\bLine\/|Snapchat|TikTok|musical_ly|BytedanceWebview|Twitter for|LinkedInApp|KAKAOTALK|Android.*; wv\)/i.test(
    ua,
  );
}
