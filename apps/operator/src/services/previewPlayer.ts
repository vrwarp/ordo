import { listAudioOutputs, PreviewPlayer, resolveDevice } from '@ordo/audio';
import type { AudioSettings } from '@ordo/domain';

type Speakers = Pick<AudioSettings, 'previewDeviceId' | 'previewDeviceLabel'>;

/**
 * The device the preview speakers are now: device ids differ per browser and origin, so one that is not found is
 * looked for by its saved name, as the house speakers are (`resolveDevice`).
 */
export async function previewDeviceId(a: Speakers): Promise<string | undefined> {
  if (!a.previewDeviceLabel) return a.previewDeviceId;
  const devices = (await listAudioOutputs({ probe: false })).map((d) => ({
    ...d,
    kind: 'audiooutput' as const,
  }));
  return resolveDevice(devices, a.previewDeviceId, a.previewDeviceLabel) ?? a.previewDeviceId;
}

/** Whether this browser can play on the preview speakers: Safari cannot choose a device. */
export function canPlayPreview(a: Speakers): boolean {
  return !a.previewDeviceId || (typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype);
}

let player: PreviewPlayer | undefined;
/** The one player of the operator's own previews, on the preview speakers. */
export async function previewPlayer(a: Speakers): Promise<PreviewPlayer> {
  const id = await previewDeviceId(a);
  if (player) player.setDevice(id);
  else player = new PreviewPlayer(id);
  return player;
}
