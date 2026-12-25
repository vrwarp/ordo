import { DEFAULT_AUDIO, DEFAULT_GENERAL, LOOK_MAIN } from '@ordo/domain';
import type { OutputConfigRes } from '@ordo/protocol';

/**
 * What a show's audience window (design/31) uses in place of the hub's `GET /output/config`, which needs an output
 * token: the Main look, sound through this computer's default device, and the fonts the deck itself carries. `moving`:
 * generated backgrounds move, as the venue has set and the presenter left it; else they show their stills.
 */
export function showConfig(outputId: string, moving = false): OutputConfigRes {
  return {
    output: {
      id: outputId,
      name: 'Show',
      kind: 'output',
      hostIndex: 1,
      lookId: LOOK_MAIN.id,
      enabled: true,
      audioMaster: true,
    },
    looks: [LOOK_MAIN],
    audio: DEFAULT_AUDIO,
    general: DEFAULT_GENERAL,
    fonts: [],
    ...(moving ? { motion: { enabled: true, moving: true } } : {}),
  };
}
