/** Notifications for "ready" and "Tell the band" (NEWS-5). An iPad has them only for an app from the Home Screen. */
import { api } from '@ordo/client';
import { BAND_ROUTES } from '@ordo/protocol';
import { band } from './store.ts';

/** 'no': this browser has none. 'refused': its settings say no, and only they can say yes again. */
export type Notes = 'on' | 'off' | 'refused' | 'no';

const reg = () => navigator.serviceWorker.getRegistration('./');
export async function notesNow(): Promise<Notes> {
  if (!('serviceWorker' in navigator) || !('PushManager' in globalThis) || !('Notification' in globalThis))
    return 'no';
  if (Notification.permission === 'denied') return 'refused';
  return (await (await reg())?.pushManager.getSubscription()) ? 'on' : 'off';
}

export async function notesOn(): Promise<Notes> {
  // Asked in the touch itself: Safari refuses it later.
  if ((await Notification.requestPermission()) !== 'granted') return notesNow();
  const r = await navigator.serviceWorker.ready;
  const { key } = await api<{ key: string }>(BAND_ROUTES.push);
  // What was made for another key, of an earlier hub, is worth nothing here.
  await (await r.pushManager.getSubscription())?.unsubscribe();
  const sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = sub.toJSON();
  await api(BAND_ROUTES.push, { method: 'POST', json: { device: band.device, sub: { endpoint, keys } } });
  return 'on';
}
export async function notesOff(): Promise<Notes> {
  await (await (await reg())?.pushManager.getSubscription())?.unsubscribe();
  await api(BAND_ROUTES.push, { method: 'POST', json: { device: band.device, sub: null } });
  return notesNow();
}
