import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** The height left over the keyboard, as `--ph-h`: iOS lays its keyboard over a page and leaves its height as it was. */
export function useViewportHeight(): void {
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const set = () => {
      const s = document.documentElement.style;
      s.setProperty('--ph-h', `${Math.round(vv.height)}px`);
      s.setProperty('--ph-top', `${Math.round(vv.offsetTop)}px`);
    };
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
      document.documentElement.style.removeProperty('--ph-h');
      document.documentElement.style.removeProperty('--ph-top');
    };
  }, []);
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
