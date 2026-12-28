import { create } from 'zustand';
import { hasBible, putBible } from '../lib/bibleCopy.ts';
import { useLive } from '../state/live.ts';

/** The Bible that comes with ordo is fetched once, while the hub is there: a verse is found without it afterwards. */
export const useBibleHere = create<{ kept: boolean }>(() => ({ kept: false }));

/** Not in the first moments of the page, which have more to do. */
const AFTER_MS = 5000;
let busy: Promise<void> | undefined;

export function keepBible(): Promise<void> {
  busy ??= (async () => {
    if (!(await hasBible())) {
      const r = await fetch('/api/v1/bible/text');
      if (!r.ok) return;
      await putBible(await r.blob());
    }
    useBibleHere.setState({ kept: true });
  })()
    .catch(() => undefined) // no store, or no hub: tried again when the hub is there again
    .finally(() => {
      busy = undefined;
    });
  return busy;
}

export function installBibleCopy(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    if (!useBibleHere.getState().kept) timer = setTimeout(() => void keepBible(), AFTER_MS);
  };
  soon();
  const off = useLive.subscribe((l, was) => {
    if (l.hubConnected && !was.hubConnected) soon();
  });
  return () => {
    clearTimeout(timer);
    off();
  };
}
