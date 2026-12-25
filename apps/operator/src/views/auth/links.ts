import { DEMO } from '@ordo/client';
import type { OrdoApp } from '@ordo/protocol';
import { thisApp } from '../../state/session.ts';

export const APP_NAME: Record<OrdoApp, string> = { booth: 'Booth', decks: 'Decks' };
export const otherApp = (a: OrdoApp = thisApp()): OrdoApp => (a === 'booth' ? 'decks' : 'booth');

/**
 * The address of one of the two apps, seen from this page: its own host name beside this one (`op.` and `decks.`), its
 * page in the demo, or its path where the hub is reached by another name.
 */
export function appUrl(
  to: OrdoApp,
  hash = '',
  at: Pick<Location, 'protocol' | 'hostname' | 'port' | 'search'> = location,
  demo = DEMO,
): string {
  if (demo) return `./${to === 'decks' ? 'decks.html' : ''}${at.search}${hash}`;
  const domain = /^(?:op|hub|decks)\.(.+)$/.exec(at.hostname)?.[1];
  if (!domain) return `/${to === 'decks' ? `${to}/` : ''}${hash}`;
  const label = to === 'decks' ? 'decks' : 'op';
  return `${at.protocol}//${label}.${domain}${at.port ? `:${at.port}` : ''}/${hash}`;
}

/** A person may open this app. */
export const opens = (a: { decks: boolean; booth: string; admin?: boolean }, app: OrdoApp): boolean =>
  app === 'decks' ? a.decks || !!a.admin : a.booth !== 'none';

/** Copies text; false where the browser does not let the page (then the text can be selected by hand). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Not offered over plain http, nor inside many apps: the older way.
    const box = document.createElement('textarea');
    box.value = text;
    box.style.cssText = 'position:fixed;opacity:0';
    document.body.append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    return ok;
  }
}
