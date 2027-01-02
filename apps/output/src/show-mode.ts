/**
 * The audience window of a show (design/31 W5): what differs from a venue's output window, which takes no input.
 * Keys and clicks go to the opener (Decks); on this screen a bar with the few controls appears while the mouse
 * moves; a window for a call never goes fullscreen by itself.
 */
export type ShowWhere = 'other' | 'here' | 'window';

export const showWhere = (q: URLSearchParams): ShowWhere => {
  const w = q.get('where');
  return w === 'other' || w === 'window' ? w : 'here';
};

/**
 * On this screen the slides are in a frame over Decks (services/show.ts there), which fills the screen itself. The page
 * they lie in then stands for the opener, for everything here and in the bus. Only of the same origin: the hub allows
 * no other to frame this page.
 */
export function adoptFrame(): boolean {
  if (window.parent === window) return false;
  window.opener = window.parent;
  return true;
}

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
  F8: 'mediaPlayPause',
  w: 'toggleBlankText',
  b: 'toggleBlack',
  // A clicker's blank button.
  '.': 'toggleBlack',
};

/** What a key does in a show, or nothing (a clicker's start and blank buttons do no harm). */
export function showKeyAction(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>,
): string | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  // A slide's number: Decks puts it together, and goes there at the Enter after it.
  if (/^\d$/.test(e.key)) return 'digit';
  return KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
}

let showCtrlChannel: BroadcastChannel | undefined;

/**
 * Same-origin control & liveness channel for a Decks show window (`ordo-show-ctrl-<id>`).
 * Keeps clicker keys, slide links, and liveness working on iPadOS Safari even after a tab is dragged
 * into an independent Safari window or the presenter tab reloads (when `window.opener` may be severed).
 */
export function initShowControlChannel(id: string): void {
  if (typeof BroadcastChannel === 'undefined' || !id) return;
  showCtrlChannel?.close();
  const ch = new BroadcastChannel(`ordo-show-ctrl-${id}`);
  showCtrlChannel = ch;
  ch.onmessage = (e) => {
    const d = e.data as { t?: string; action?: string } | null;
    if (d?.t === 'ordo.show' && d.action === 'ping') {
      ch.postMessage({ t: 'ordo.show', action: 'pong' });
    }
  };
  ch.postMessage({ t: 'ordo.show', action: 'ready' });
  const bye = () => {
    try {
      ch.postMessage({ t: 'ordo.show', action: 'bye' });
    } catch {
      /* closing */
    }
  };
  window.addEventListener('pagehide', bye);
  window.addEventListener('beforeunload', bye);
}

export function tellOpener(action: string, more: { link?: string; key?: string } = {}): void {
  const msg = { t: 'ordo.show', action, ...more };
  let sentToOpener = false;
  try {
    const op = window.opener as Window | null;
    if (op && !op.closed) {
      op.postMessage(msg, location.origin);
      sentToOpener = true;
    }
  } catch {
    /* Decks is gone or detached */
  }
  if (!sentToOpener) {
    try {
      showCtrlChannel?.postMessage(msg);
    } catch {
      /* channel closed */
    }
  }
}

let soundPrompt: HTMLButtonElement | undefined;
/** The browser plays no sound before a click in this window: said here, where the click helps. It is no Next. */
export function promptForSound(blocked: boolean): void {
  soundPrompt?.remove();
  soundPrompt = undefined;
  if (!blocked) return;
  soundPrompt = document.createElement('button');
  soundPrompt.type = 'button';
  soundPrompt.className = 'fs-prompt sound-prompt';
  soundPrompt.textContent = 'The browser blocked the sound. Click here to hear it.';
  document.body.appendChild(soundPrompt);
}

/** Whether what Decks says to all windows of shows is for this one: `who` opened it, or nobody in particular (a PIN). */
export function showEnds(m: unknown, id: string, who: string): boolean {
  if (!m || typeof m !== 'object') return false;
  const d = m as { id?: unknown; who?: unknown; notWho?: unknown };
  if (d.id !== undefined) return d.id === id;
  if (!who) return false;
  return d.who === who || (typeof d.notWho === 'string' && d.notWho !== who);
}

/** Closes this window when its show ends, also when the page that opened it is gone. */
export function closeWithShow(id: string, who: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  new BroadcastChannel('ordo-show-window').onmessage = (e) => {
    if (!showEnds(e.data, id, who)) return;
    // Should the browser not close it, nothing is left to see.
    document.body.style.visibility = 'hidden';
    window.close();
    // A frame cannot: Decks takes it away.
    if (window.parent !== window) tellOpener('end');
  };
}

type LinkArea = { x: number; y: number; w: number; h: number; link: string };

/**
 * The links on the slide (Decks sends where they are): a click on one opens it, a slide's link goes to that slide.
 * Returns what a click at a point of the page does: true when it was a link's.
 */
export function installShowLinks(picture: HTMLElement): (e: MouseEvent) => boolean {
  let areas: LinkArea[] = [];
  const at = (e: MouseEvent): LinkArea | undefined => {
    // The picture is 16:9 inside its element.
    const r = picture.getBoundingClientRect();
    const k = Math.min(r.width / 1920, r.height / 1080);
    if (!k) return undefined;
    const x = (e.clientX - r.left - (r.width - 1920 * k) / 2) / k;
    const y = (e.clientY - r.top - (r.height - 1080 * k) / 2) / k;
    return areas.findLast((a) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h);
  };
  const applyLinks = (d: { t?: string; areas?: LinkArea[] } | null) => {
    if (d?.t !== 'ordo.links') return;
    areas = Array.isArray(d.areas) ? d.areas : [];
  };
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.opener) return;
    applyLinks(e.data as { t?: string; areas?: LinkArea[] } | null);
  });
  showCtrlChannel?.addEventListener('message', (e) => {
    applyLinks(e.data as { t?: string; areas?: LinkArea[] } | null);
  });
  window.addEventListener('pointermove', (e) => {
    document.body.classList.toggle('on-link', !!at(e));
  });
  tellOpener('links');
  return (e) => {
    const link = at(e)?.link;
    if (!link) return false;
    if (link.startsWith('slide:')) tellOpener('slide', { link });
    else if (/^(https?|mailto|tel):/i.test(link)) window.open(link, '_blank', 'noopener');
    return true;
  };
}

/** The bar of a show on this screen: shown while the mouse moves and on a touch, gone after 2.5 s. */
export function installShowBar(): void {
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
  // A finger moves nothing before it taps, and a tablet has no Escape: the bar is there at the start and after each tap.
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') show();
  });
  if (matchMedia('(hover: none)').matches) show();
}

/** Hover bar for a paired room computer: fullscreen toggle and End session. */
export function installPairBar(onFullscreen: () => void, onEnd: () => void): void {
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
  button('Fullscreen', onFullscreen);
  button('End', onEnd);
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
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') show();
  });
  if (matchMedia('(hover: none)').matches) show();
}
