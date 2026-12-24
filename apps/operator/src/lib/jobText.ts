import type { Job } from '@ordo/protocol';

/** What the hub's running jobs do, in one line for the status bar; undefined when none runs. */
export function jobsText(
  jobs: readonly Pick<Job, 'kind' | 'state' | 'progress' | 'waiting'>[],
): string | undefined {
  // One held until the service ends does nothing now.
  const active = jobs.filter((j) => (j.state === 'queued' || j.state === 'running') && !j.waiting);
  const first = active[0];
  if (!first) return undefined;
  const kinds = new Set(active.map((j) => work(j.kind)));
  const verb = kinds.size === 1 ? work(first.kind) : 'Working on';
  return active.length === 1
    ? `${verb} a ${first.kind.startsWith('font') ? 'font' : 'file'} (${Math.round(first.progress * 100)}%)`
    : `${verb} ${active.length} ${verb === 'Getting' ? 'fonts' : 'files'}`;
}

/** Media is prepared for the screens, fonts are fetched; every other job imports a file. */
function work(kind: string): 'Preparing' | 'Getting' | 'Importing' {
  if (kind === 'media') return 'Preparing';
  return kind.startsWith('font') ? 'Getting' : 'Importing';
}

/** An import job's state on its row. */
export const IMPORT_STATE_LABEL: Readonly<Record<Job['state'], string>> = {
  queued: 'Waiting',
  running: 'Importing',
  done: 'Done',
  failed: 'Failed',
};
