/**
 * The audience window of a show (design/31 W5): what differs from a venue's output window, which takes no input.
 * Keys and clicks go to the opener (Decks); on the only screen a bar with the few controls appears while the mouse
 * moves; a window for a call never goes fullscreen by itself.
 */
export type ShowWhere = 'other' | 'here' | 'window';

export const showWhere = (q: URLSearchParams): ShowWhere => {
  const w = q.get('where');
  return w === 'other' || w === 'window' ? w : 'here';
};

const KEYS: Readonly<Record<string, string>> = {
  PageDown: 'next',
  ArrowRight: 'next',
  ArrowDown: 'next',
  ' ': 'next',
  Enter: 'next',
  n: 'next',
  PageUp: 'prev',
  ArrowLeft: 'prev',
  ArrowUp: 'prev',
  Backspace: 'prev',
  p: 'prev',
  Home: 'firstSlide',
  End: 'lastSlide',
};

/** What a key does in a show, or nothing (a clicker's start and blank buttons do no harm). */
export function showKeyAction(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>,
): string | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  return KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
}

export function tellOpener(action: string): void {
  try {
    (window.opener as Window | null)?.postMessage({ t: 'ordo.show', action }, location.origin);
  } catch {
    /* Decks is gone: the picture stays */
  }
}

/** The bar of a show on its only screen: shown while the mouse moves, gone after 2.5 s. */
export function installShowBar(goFullscreen: () => void): void {
  const bar = document.createElement('div');
  bar.className = 'show-bar';
  const button = (label: string, act: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      b.blur();
      act();
    });
    bar.appendChild(b);
    return b;
  };
  button('‹ Back', () => tellOpener('prev'));
  button('Next ›', () => tellOpener('next'));
  const fs = button('Full screen', goFullscreen);
  button('End show', () => tellOpener('end'));
  document.body.appendChild(bar);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = () => {
    document.body.classList.add('show-controls');
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!bar.matches(':hover')) document.body.classList.remove('show-controls');
    }, 2500);
  };
  window.addEventListener('pointermove', show);
  const sync = () => {
    fs.hidden = !!document.fullscreenElement;
    // Leaving fullscreen (Escape) keeps the show: the bar says how to go back or end it.
    if (!document.fullscreenElement) show();
  };
  document.addEventListener('fullscreenchange', sync);
  sync();
}
