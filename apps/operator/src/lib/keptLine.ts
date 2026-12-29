import { formatBytes } from '@ordo/domain';
import type { KeptDeck } from '../core/keptDecks.ts';
import type { ShowPage } from '../services/showPage.ts';

export type KeptLine = {
  tone: 'ready' | 'busy' | 'not';
  /** On the deck's card. */
  tag: string;
  text: string;
  /** 0 to 1, while it downloads. */
  part?: number;
};

/** How far a kept deck is, in words (design/43). `ready` is said only when a show could start here with the hub gone. */
export function keptLine(k: KeptDeck, page: ShowPage, connected: boolean): KeptLine {
  const not = (text: string): KeptLine => ({ tone: 'not', tag: 'Not ready to take along', text });
  if (page === 'never')
    return not('This browser can’t keep decks here. Open ordo in Chrome or Edge, at an address with https.');
  if (k.state === 'stopped') return not(`This deck can’t be presented: ${k.error ?? 'something is wrong'}`);
  if (k.state === 'short' || page === 'short') {
    const left = k.bytes - k.here;
    return not(
      `There is not enough space on this computer. ${left > 0 ? `${formatBytes(left)} still has to be downloaded. ` : ''}It goes on by itself when there is space.`,
    );
  }
  if (k.state === 'getting' || (k.state === 'ready' && page !== 'here' && connected && page !== 'missing')) {
    const part = k.bytes ? k.here / k.bytes : 0;
    return k.state === 'getting' && k.bytes
      ? {
          tone: 'busy',
          tag: `Downloading ${Math.floor(part * 100)}%`,
          text: `Downloading: ${formatBytes(k.here)} of ${formatBytes(k.bytes)}`,
          part,
        }
      : { tone: 'busy', tag: 'Getting ready', text: 'Getting ready' };
  }
  if (k.state === 'missing') {
    const names = k.missing.slice(0, 2).map((n) => `“${n}”`);
    const more = k.missing.length - names.length;
    return not(
      `Not here yet: ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}. ${
        connected ? 'It is tried again in a moment.' : 'The rest is downloaded when you are connected again.'
      }`,
    );
  }
  if (page !== 'here')
    return not(
      connected
        ? 'The page that shows the slides could not be kept. It is tried again in a moment.'
        : 'This computer can’t show slides without the internet yet. Connect it once more.',
    );
  return { tone: 'ready', tag: 'On this computer', text: 'Ready without the internet' };
}
