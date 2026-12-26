import { useEffect, useLayoutEffect, useRef, useState } from 'react';

let users = 0;

/**
 * What the keyboard leaves of the screen, as `--ph-h` and `--ph-top` for as long as anyone asks: iOS, and Chrome on Android,
 * lay the keyboard over a page and leave its height as it was. A page that is pinched larger keeps its size.
 */
export function useViewportHeight(on = true): void {
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    if (!vv || !on) return;
    const s = document.documentElement.style;
    const set = () => {
      const zoomed = vv.scale > 1.01;
      s.setProperty('--ph-h', `${Math.round(vv.height * vv.scale)}px`);
      s.setProperty('--ph-top', `${zoomed ? 0 : Math.round(vv.offsetTop)}px`);
    };
    users++;
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
      if (--users > 0) return;
      s.removeProperty('--ph-h');
      s.removeProperty('--ph-top');
    };
  }, [on]);
}

/** Whether the keyboard is up: there is much less to see than there was. A keyboard on the table takes nothing. */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  const most = useRef({ w: 0, h: 0 });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const see = () => {
      if (Math.abs(vv.width - most.current.w) > 1) most.current = { w: vv.width, h: window.innerHeight };
      most.current.h = Math.max(most.current.h, vv.height);
      const el = document.activeElement;
      const typing = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
      setUp(typing && most.current.h - vv.height > 150);
    };
    see();
    vv.addEventListener('resize', see);
    document.addEventListener('focusin', see);
    return () => {
      vv.removeEventListener('resize', see);
      document.removeEventListener('focusin', see);
    };
  }, []);
  return up;
}
