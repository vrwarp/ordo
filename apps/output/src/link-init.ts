import type { MainToLink } from './host-protocol.ts';
import type { PictureSwitch } from './picture-contract.ts';
import { pictureInit } from './picture-gate.ts';
import type { ArmHSwitches } from './switches.ts';

export type LinkInit = Extract<MainToLink, { t: 'init' }>;

/**
 * The link worker's init (host.ts `startLink`), sent on every generation. With pictures on (or the switch absent)
 * it is the init main sent before B1, key for key; `?picture=off` adds `picture: 'off'` only (guidance 65 T4).
 */
export function linkInit(o: {
  outputId: string;
  token: string;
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
}): LinkInit {
  return {
    t: 'init',
    outputId: o.outputId,
    token: o.token,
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
  };
}
