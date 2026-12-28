import { api, ApiFailure, demoWithoutHub } from '@ordo/client';
import { liveFixesOf, LiveFixes, type ResolvedPlaylist } from '@ordo/domain';
import { accessTo, mayEdit } from '../lib/access.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { errorText, toast } from '../state/toasts.ts';
import { log } from './log.ts';

/*
 * What was changed live goes into the library when the service ends (ADR 0015). The hub does it for the services it runs;
 * for one that ended on this computer while the hub was away, this keeps the changes until the hub has taken them.
 */

const KEY = 'ordo.op.serviceFixes';

function read(): LiveFixes[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown[];
    return list.flatMap((x) => {
      const r = LiveFixes.safeParse(x);
      return r.success ? [r.data] : [];
    });
  } catch {
    return [];
  }
}
function write(list: LiveFixes[]): boolean {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

/** The service of `snap` ends. `here`: on this computer, so no hub knows what was changed. */
export function serviceEnded(snap: ResolvedPlaylist, here: boolean): void {
  const lib = useLibrary.getState().data;
  const at = <T extends { id: string; rev: number }>(list: readonly T[], id: string, rev: number) =>
    list.find((x) => x.id === id && x.rev === rev);
  const { playlist, presentations } = snap;
  const fixes = liveFixesOf(snap, {
    playlist: at(lib.playlists, playlist.id, playlist.rev),
    deck: (id) => at(lib.presentations, id, presentations[id]?.rev ?? -1),
  });
  if (!fixes) return;
  const viewed = fixes.decks.filter((d) => !mayEdit(accessTo(lib, 'presentations', d.id)));
  if (viewed.length)
    toast(
      `The live text fixes in ${viewed.map((d) => `“${presentations[d.id]?.title}”`).join(', ')} are not saved: Booth may only view ${viewed.length === 1 ? 'this deck' : 'these decks'}.`,
      'warn',
      12_000,
    );
  if (!here) return;
  if (!write([...read(), fixes])) log('warn', 'could not keep what was changed live: no storage');
  void sendServiceFixes();
}

let sending = false;
/** Hands over what is kept, oldest first; what the hub does not take now is sent when it is there again. */
export async function sendServiceFixes(): Promise<void> {
  if (sending || !(useLive.getState().hubConnected || demoWithoutHub())) return;
  sending = true;
  try {
    for (let [next] = read(); next; [next] = read()) {
      try {
        await api('/service-fixes', { method: 'POST', json: next });
      } catch (e) {
        const { status } = e as ApiFailure;
        // The hub will never take these: say so once and let go of them.
        if (!(e instanceof ApiFailure) || ![400, 413, 422].includes(status)) throw e;
        toast(`The changes made live could not be saved: ${errorText(e)}`, 'error');
      }
      write(read().slice(1));
    }
  } catch (e) {
    log('warn', `changes made live wait for the hub: ${errorText(e)}`);
  } finally {
    sending = false;
  }
}
