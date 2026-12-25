import { api } from '@ordo/client';
import type { Media, MidiTrigger } from '@ordo/domain';
import { upsertLocal } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';

/** The fields of a media item its details edit; `midi: null` removes the lighting. */
export type MediaPatch = Partial<Pick<Media, 'loop' | 'isBackground'>> & {
  midi?: MidiTrigger | null;
  audio?: { pairId?: string; gainDb: number };
};

const withPatch = (m: Media, p: MediaPatch | undefined): Media => {
  if (!p) return m;
  const { midi, ...rest } = p;
  return { ...m, ...rest, ...(midi !== undefined ? { midi: midi ?? undefined } : {}) } as Media;
};

/** Changes not sent yet, per item being saved. */
const waiting = new Map<string, MediaPatch | undefined>();

/**
 * Change fields of a media item. The change shows at once, and the changes of one item are sent one after
 * another, so quick clicks add up instead of refusing each other. A refused change puts back what the hub has.
 */
export async function patchMedia(m: Media, patch: MediaPatch): Promise<void> {
  upsertLocal('media', withPatch(m, patch));
  if (waiting.has(m.id)) {
    waiting.set(m.id, { ...waiting.get(m.id), ...patch });
    return;
  }
  let saved = m;
  let next: MediaPatch | undefined = patch;
  try {
    while (next) {
      waiting.set(m.id, undefined);
      saved = await api<Media>(`/media/${encodeURIComponent(m.id)}`, { method: 'PUT', json: next });
      next = waiting.get(m.id);
      upsertLocal('media', withPatch(saved, next));
    }
  } catch (e) {
    upsertLocal('media', saved);
    toast(`Could not change ${m.name}: ${errorText(e)}`, 'error');
  } finally {
    waiting.delete(m.id);
  }
}
