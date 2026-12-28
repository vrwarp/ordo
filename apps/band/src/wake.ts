/** The screen stays on while a set is open (TURN-3). `refused`: the iPad took it back, for a low battery say. */
let lock: WakeLockSentinel | undefined;
let wanted = false;
const subs = new Set<() => void>();
export let refused = false;
const say = (r: boolean) => {
  if (refused === r) return;
  refused = r;
  for (const f of subs) f();
};
export const wakeSubscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const wakeRefused = () => refused;
export async function stayOn(on: boolean): Promise<void> {
  wanted = on;
  if (!on) {
    const l = lock;
    lock = undefined;
    await l?.release().catch(() => {});
    say(false);
    return;
  }
  if (lock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    const l = await navigator.wakeLock.request('screen');
    lock = l;
    say(false);
    l.addEventListener('release', () => {
      if (lock !== l) return;
      lock = undefined;
      // Going away is not a refusal; it is asked for again on coming back.
      if (wanted && document.visibilityState === 'visible') void stayOn(true);
    });
  } catch {
    say(true);
  }
}
document.addEventListener('visibilitychange', () => {
  if (wanted && document.visibilityState === 'visible') void stayOn(true);
});
