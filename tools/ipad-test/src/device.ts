/** What this iPad says about itself. */
export const isApp = (): boolean =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Safari says its version, a Home Screen app does not. */
export const versionSaid = (ua = navigator.userAgent): string => /Version\/([\d.]+)/.exec(ua)?.[1] ?? '';

/** Whether there is a network: the browser says "online" behind a login page too, so the page asks for a file. */
export async function hasNetwork(): Promise<boolean> {
  try {
    const r = await fetch(`./probe.txt?${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    return r.ok && (await r.text()).trim() === 'ok';
  } catch {
    return false;
  }
}

export const span = (ms: number): string => {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 7_200_000) return `${Math.round(ms / 60_000)} min`;
  if (ms < 172_800_000) return `${(ms / 3_600_000).toFixed(1)} h`;
  return `${Math.round(ms / 86_400_000)} days`;
};

/** Asks to keep the screen on, and asks again whenever the iPad took it back and the page is in front. */
export class Awake {
  private lock?: WakeLockSentinel;
  private on = true;
  private told: (s: string) => void;
  constructor(told: (s: string) => void) {
    this.told = told;
    document.addEventListener('visibilitychange', this.ask);
    void this.ask();
  }
  private ask = async (): Promise<void> => {
    if (!this.on || document.visibilityState !== 'visible' || (this.lock && !this.lock.released)) return;
    if (!('wakeLock' in navigator)) return this.told('This iPad cannot be asked to keep its screen on');
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!this.on) return void lock.release();
      this.lock = lock;
      this.told('The iPad agreed to keep its screen on');
      lock.addEventListener('release', () => {
        if (!this.on) return;
        this.told('The iPad took the permission back');
        setTimeout(() => void this.ask(), 1000);
      });
    } catch (e) {
      this.told(`The iPad refused to keep its screen on: ${String(e)}`);
    }
  };
  stop(): void {
    this.on = false;
    document.removeEventListener('visibilitychange', this.ask);
    void this.lock?.release();
  }
}
