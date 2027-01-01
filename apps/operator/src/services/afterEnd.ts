import { bandUsed, openCount } from '../lib/bandPlan.ts';
import { parseRoute } from '../lib/route.ts';
import { useBand } from '../state/band.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { toast } from '../state/toasts.ts';

/*
 * What is told once a service or a rehearsal has ended (prd/16 REH-3, REH-4, AFTER-1). Its record comes a moment later, and
 * the notice stays for a while: both outlive the Live page, so nothing of this belongs to a page.
 */

/** A record that comes later than this is no news. */
const NEWS_MS = 120_000;

const onLive = (): boolean => (parseRoute(location.hash)?.name ?? 'live') === 'live';

/** Once a rehearsal has ended, what was tried in it; after a service only a word that it is there. */
export function watchEnd(): () => void {
  let ended: { plan: string; rehearsal: boolean; known: ReadonlySet<string> } | undefined;
  const look = () => {
    if (!ended) return;
    const { plan, rehearsal, known } = ended;
    const mine = useBand
      .getState()
      .left.filter((l) => l.plan === plan && !known.has(l.id) && Date.now() - l.at < NEWS_MS);
    if (!mine.length) return;
    ended = undefined;
    const { presentations, playlists } = useLibrary.getState().data;
    const differs = openCount(mine, playlists) > 0;
    // A rehearsal keeps nothing of the plan by itself, so a church without charts hears of it too.
    if (rehearsal ? !differs : !bandUsed(presentations)) return;
    const open = () => useBand.setState({ after: plan });
    // On another page somebody is at work already: a window of its own would be in the way.
    if (rehearsal && onLive()) return open();
    toast(differs ? 'Some of it was not as planned.' : 'The service has ended.', 'info', 20_000, {
      label: differs ? 'What was different' : 'Was it a practice?',
      run: open,
    });
  };
  const offs = [
    useLive.subscribe(({ state }, { state: was }) => {
      if (state.mode === 'live') ended = undefined;
      else if (was.mode === 'live' && was.resolved)
        ended = {
          plan: was.resolved.playlist.id,
          rehearsal: !!was.rehearsal,
          known: new Set(useBand.getState().left.map((l) => l.id)),
        };
    }),
    useBand.subscribe((s, was) => {
      if (s.left !== was.left) look();
    }),
  ];
  return () => {
    for (const off of offs) off();
  };
}
