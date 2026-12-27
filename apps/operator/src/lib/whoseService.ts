import { api } from '@ordo/client';
import { formatClock } from '@ordo/domain';
import { type LiveSummaryRes, ROUTES } from '@ordo/protocol';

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

/** What End service asks. */
export function endServiceText(
  name: string | undefined,
  started: LiveSummaryRes['started'],
  clock: { timeZone: string; clock24h: boolean },
): { title: string; text: string } {
  const what = name ? `“${name}”` : 'the service';
  const at =
    started?.at === undefined ? '' : ` at ${formatClock(started.at, clock.timeZone, clock.clock24h)}`;
  const who =
    !started || started.here
      ? ''
      : `${what[0]!.toUpperCase()}${what.slice(1)} was started${at} ${started.by ? `by ${started.by}` : 'on another computer'}.\n\n`;
  return {
    title: who ? 'End someone else’s service?' : 'End service',
    text: `${who}Clear every screen, end ${what}, and unlock the playlist for editing?`,
  };
}
