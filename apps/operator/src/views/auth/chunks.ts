import { chunk } from '../../pages.ts';

/**
 * The pages of signing in with an account and of the account window (design/34 §3), loaded when first shown: neither app
 * starts with them, and a hub without accounts never asks for them. Apart from `PAGES`, whose pages a computer preloads.
 */
export const SIGN_IN = chunk('./SignIn.tsx', () => import('./SignIn.tsx').then((m) => m.SignIn));
export const ARRIVAL = chunk('./Arrivals.tsx', () => import('./Arrivals.tsx').then((m) => m.Arrivals));
export const ACCOUNT = chunk('../account/AccountWindow.tsx', () =>
  import('../account/AccountWindow.tsx').then((m) => m.AccountWindow),
);
