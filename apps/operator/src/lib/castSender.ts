/**
 * Google's Cast library for pages (design/46), as far as it is used here. Its script comes from Google, who allow no
 * other copy, and only on a hub that has a Cast application: the hub's policy lets it in nowhere else.
 */
const SCRIPT = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';

export type CastSession = {
  sendMessage(ns: string, m: unknown): Promise<unknown>;
  addMessageListener(ns: string, fn: (ns: string, m: string) => void): void;
  getCastDevice(): { friendlyName?: string };
  endSession(stop: boolean): void;
};
export type CastContext = {
  setOptions(o: { receiverApplicationId: string; autoJoinPolicy: string }): void;
  requestSession(): Promise<unknown>;
  getCurrentSession(): CastSession | null;
  addEventListener(type: string, fn: (e: { sessionState: string }) => void): void;
};
type Win = {
  chrome?: { cast?: { AutoJoinPolicy: { TAB_AND_ORIGIN_SCOPED: string } } };
  cast?: { framework: { CastContext: { getInstance(): CastContext } } };
  __onGCastApiAvailable?: (ok: boolean) => void;
};
const win = () => window as unknown as Win;

/** Chrome and Edge on a computer, and Chrome on Android: nobody else can cast. */
export const canCast = (): boolean =>
  typeof window !== 'undefined' && !!win().chrome && 'PresentationRequest' in window;

let ready: Promise<CastContext> | undefined;

export function castContext(appId: string): Promise<CastContext> {
  ready ??= new Promise<CastContext>((resolve, reject) => {
    const fail = () => reject(new Error('Google Cast could not be loaded. Check the internet connection.'));
    const late = setTimeout(fail, 15_000);
    win().__onGCastApiAvailable = (ok) => {
      clearTimeout(late);
      const c = ok ? win().cast?.framework.CastContext.getInstance() : undefined;
      if (!c) return fail();
      c.setOptions({
        receiverApplicationId: appId,
        // A reload of this tab finds its TV again; another tab leaves it alone.
        autoJoinPolicy: win().chrome!.cast!.AutoJoinPolicy.TAB_AND_ORIGIN_SCOPED,
      });
      resolve(c);
    };
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.onerror = () => {
      clearTimeout(late);
      fail();
    };
    document.head.append(s);
  });
  ready.catch(() => {
    ready = undefined;
  });
  return ready;
}
