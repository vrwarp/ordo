import { api } from '@ordo/client';
import { formatClock } from '@ordo/domain';
import { type LeftOutRes, type LiveSummaryRes, ROUTES } from '@ordo/protocol';
import { choiceDialog } from '../components/Confirm.tsx';

/** How long End service waits to hear who went live. */
const WAIT_MS = 800;

/** Who went live with the running service, as the hub knows it; undefined without an answer in time. */
export function whoseService(): Promise<LiveSummaryRes['started']> {
  return Promise.race([
    api<LiveSummaryRes>(ROUTES.liveSummary).then(
      (r) => r.started,
      () => undefined,
    ),
    new Promise<undefined>((done) => setTimeout(() => done(undefined), WAIT_MS)),
  ]);
}

/** What End service asks. `room`: its name, in a church with more than one. */
export function endServiceText(
  name: string | undefined,
  started: LiveSummaryRes['started'],
  clock: { timeZone: string; clock24h: boolean },
  room?: string,
): { title: string; text: string } {
  const what = name ? `“${name}”` : 'the service';
  const at =
    started?.at === undefined ? '' : ` at ${formatClock(started.at, clock.timeZone, clock.clock24h)}`;
  const who =
    !started || started.here
      ? ''
      : `${what[0]!.toUpperCase()}${what.slice(1)} was started${at} ${started.by ? `by ${started.by}` : 'on another computer'}.\n\n`;
  return {
    title: who ? 'End someone else’s service?' : room ? `End the service in ${room}` : 'End service',
    text: `${who}Clear every screen${room ? ` of ${room}` : ''} and end ${what}?`,
  };
}

/** What whoever ended the service reads about the words fixed live that were not put into the decks. */
export function leftOutText(leftOut: LeftOutRes['leftOut']): string {
  const lines = leftOut.flatMap((d) =>
    (d.texts.length ? d.texts : ['']).map(
      (t) => `• “${d.title}”${t ? `: ${t.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`,
    ),
  );
  const more = lines.length - 12;
  return `Somebody changed the same words during the service, or the deck can no longer be changed, so these fixes are not in the decks:\n${lines.slice(0, 12).join('\n')}${more > 0 ? `\n• and ${more} more` : ''}\n\nOpen the deck to put them in by hand.`;
}

/** After End service: says which fixes were left out, when any were. */
export async function tellLeftOut(id: string): Promise<void> {
  const r = await api<LeftOutRes>(`/services/${encodeURIComponent(id)}/left-out`).catch(() => undefined);
  if (!r?.leftOut.length) return;
  await choiceDialog({
    title: 'Some fixes were left out',
    text: leftOutText(r.leftOut),
    cancelValue: 'ok',
    choices: [{ value: 'ok', label: 'OK', tone: 'primary', autoFocus: true }],
  });
}
