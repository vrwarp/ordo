import { api } from '@ordo/client';
import type { Media } from '@ordo/domain';
import { confirmDialog } from '../components/Confirm.tsx';
import { errorText, toast } from '../state/toasts.ts';

/** "Add to shared media": one of this person's own pictures or clips becomes everyone's, for good (§4.3). */
export async function addToSharedMedia(m: Media): Promise<void> {
  if (
    !(await confirmDialog(
      'Add to shared media?',
      `Everyone in Decks and Booth can then use “${m.name}”. It belongs to all of them from then on, not to you alone.`,
      'Add to shared media',
    ))
  )
    return;
  try {
    await api(`/media/${encodeURIComponent(m.id)}/share`, { method: 'POST' });
    toast(`“${m.name}” is in the shared media.`, 'ok');
  } catch (e) {
    toast(`Could not add “${m.name}” to the shared media: ${errorText(e)}`, 'error');
  }
}
