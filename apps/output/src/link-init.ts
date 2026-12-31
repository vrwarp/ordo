import type { MainToLink } from './host-protocol.ts';
import type { PictureSwitch } from './picture-contract.ts';
import { pictureInit } from './picture-gate.ts';
import type { ArmHSwitches } from './switches.ts';

export type LinkInit = Extract<MainToLink, { t: 'init' }>;

/**
 * The link worker's init (host.ts `startLink`), sent on every generation. With pictures on (or the switch absent)
 * it is the init main sent before B1, key for key; `?picture=off` adds `picture: 'off'` only.
 */
export function linkInit(o: {
  outputId: string;
  token: string;
  /** The room in the window's address (design/39 §4). */
  room?: string | undefined;
  width: number;
  height: number;
  testMode: boolean;
  generation: number;
  bridge: MessagePort;
  busPort: MessagePort | undefined;
  reloadReason: string | undefined;
  picture: PictureSwitch | undefined;
  armH?: ArmHSwitches | undefined;
  goCounter?: SharedArrayBuffer | undefined;
  /** Track G `?arm=wait` (switches.ts): the link's GO path of 0.14.0 (no FLIP_QUIET_MS hold). */
  arm?: 'wait' | undefined;
  /** The audience window of a show (design/31). */
  show?: boolean | undefined;
  moving?: boolean | undefined;
  still?: boolean | undefined;
  pairId?: string | undefined;
}): LinkInit {
  return {
    t: 'init',
    outputId: o.outputId,
    token: o.token,
    ...(o.room ? { room: o.room } : {}),
    width: o.width,
    height: o.height,
    testMode: o.testMode,
    generation: o.generation,
    bridge: o.bridge,
    busPort: o.busPort,
    reloadReason: o.generation === 0 ? o.reloadReason : undefined,
    ...pictureInit(o.picture),
    ...(o.armH ? { armH: o.armH } : {}),
    ...(o.goCounter ? { goCounter: o.goCounter } : {}),
    ...(o.arm === 'wait' ? { arm: 'wait' as const } : {}),
    ...(o.show ? { show: true as const } : {}),
    ...(o.show && o.moving ? { moving: true as const } : {}),
    ...(o.show && o.still ? { still: true as const } : {}),
    ...(o.pairId ? { pairId: o.pairId } : {}),
  };
}
