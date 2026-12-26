import { api } from '@ordo/client';
import type { Media } from '@ordo/domain';
import { confirmDialog } from '../components/Confirm.tsx';
import { errorText, toast } from '../state/toasts.ts';

/** "Add to shared media": one of this person's own pictures or clips becomes the church's, for good (§4.3). */
export async function addToSharedMedia(m: Media): Promise<void> {
  if (
    !(await confirmDialog(
      'Add to shared media?',
      `Everyone in Decks and Booth can then use “${m.name}”. It belongs to the church from then on, not you.`,
      'Add to shared media',
    ))
  )
    return;
  try {
    await api(`/media/${encodeURIComponent(m.id)}/share`, { method: 'POST' });
    toast(`“${m.name}” was added to shared media.`, 'ok');
  } catch (e) {
    toast(`Couldn’t add “${m.name}” to shared media: ${errorText(e)}`, 'error');
  }
}
