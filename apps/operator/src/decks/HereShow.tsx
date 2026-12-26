import { selectSlide } from '../views/editor/editorStore.ts';
import { editHash, parseDecksRoute } from './route.ts';
import { useShowRun } from './useShowRun.ts';

/**
 * A show on this screen (design/31 W5): its slides lie over the page (services/show.ts `fillScreen`), which stays as it
 * was. When it ends the editor is on the slide shown last.
 */
export function HereShow({ id }: { id: string }) {
  useShowRun(id, (last) => {
    const route = parseDecksRoute(location.hash);
    // From the page of a show that was over.
    if (route.name === 'present') location.hash = editHash(id);
    else if (route.name !== 'edit' || route.id !== id) return;
    if (last) setTimeout(() => selectSlide(last), 0);
  });
  return null;
}
