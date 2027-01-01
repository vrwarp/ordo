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
      const h = zoomed ? vv.height * vv.scale : Math.min(vv.height, window.innerHeight);
      s.setProperty('--ph-h', `${Math.round(h)}px`);
      s.setProperty('--ph-top', `${zoomed ? 0 : Math.round(vv.offsetTop)}px`);
    };
    users++;
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    window.addEventListener('resize', set);
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
      window.removeEventListener('resize', set);
      if (--users > 0) return;
      s.removeProperty('--ph-h');
      s.removeProperty('--ph-top');
    };
  }, [on]);
}

/** Whether less than `px` of the page's height is seen: a phone on its side with the keyboard up. */
export function useLowerThan(px: number): boolean {
  const [low, setLow] = useState(false);
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    // A page that is pinched larger is as high as it was.
    const see = () => setLow(Math.min(vv.height * Math.max(1, vv.scale), window.innerHeight) < px);
    see();
    vv.addEventListener('resize', see);
    window.addEventListener('resize', see);
    return () => {
      vv.removeEventListener('resize', see);
      window.removeEventListener('resize', see);
    };
  }, [px]);
  return low;
}

/** Whether the keyboard is up: there is much less to see than there was. A keyboard on the table takes nothing. */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  const most = useRef({ w: 0, h: 0 });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const see = () => {
      const curH = Math.min(vv.height, window.innerHeight);
      if (Math.abs(vv.width - most.current.w) > 1) most.current = { w: vv.width, h: curH };
      most.current.h = Math.max(most.current.h, curH);
      const el = document.activeElement;
      const typing = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
      setUp(typing && most.current.h - curH > 150);
    };
    see();
    vv.addEventListener('resize', see);
    window.addEventListener('resize', see);
    document.addEventListener('focusin', see);
    document.addEventListener('focusout', see);
    return () => {
      vv.removeEventListener('resize', see);
      window.removeEventListener('resize', see);
      document.removeEventListener('focusin', see);
      document.removeEventListener('focusout', see);
    };
  }, []);
  return up;
}
