import type { PictureSwitch } from './picture-contract.ts';

/**
 * B1's single gate (guidance 65): the link asks "pictures?" only through `picturesOn`. Pictures of heavy slides are
 * drawn only when the URL has not turned them off (`?picture=off`, test mode) AND the hub said its pictures are on
 * (the public `GET /health` field `prerender`, the hub's effective answer). Anything unknown (not fetched yet, the
 * fetch failed, a hub from before B1 with no field, the legacy demo hub) is OFF: the base path, main's behaviour.
 */
export function picturesOn(sw: PictureSwitch, hubPrerender: unknown): boolean {
  return sw !== 'off' && hubPrerender === 'on';
}

/**
 * The link init's picture field (host.ts): `{picture: 'off'}` only for the switch; with pictures on the init is
 * byte-for-byte what it was before B1 (no field at all).
 */
export function pictureInit(sw: PictureSwitch | undefined): { picture?: 'off' } {
  return sw === 'off' ? { picture: 'off' } : {};
}

/**
 * Whether the host acts on a `restartWorker` request (guidance 61 item 4): one about generation `reqGen` is
 * dropped when another generation already runs (`current`); no generation named (main's requests) always acts.
 */
export function shouldRestart(reqGen: number | undefined, current: number): boolean {
  return reqGen === undefined || reqGen === current;
}
