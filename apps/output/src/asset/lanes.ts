/** The lanes the jobs run in (lanes.ts). This file, pictures.ts, late.ts and run.ts name one another: a job queues others. None uses
 * another while it loads, only once a message came. */
import { type LaneJob, Lanes } from '../lanes.ts';
import type { JobSpan } from '../picture-contract.ts';
import { pictures } from './pictures.ts';

/**
 * Decodes at once in the B1 picture pool (design/29 §1.6 (B1)): one, so a picture decode once started is the only one
 * of its kind and the most urgent picture waits for nothing else; the general pool keeps main's two for photos. One
 * cancelled decode may run beside it until it settles (`letGo`, Q151).
 */
const PICTURE_DECODES = 1;

export const lanes = new Lanes({
  pools: { picture: PICTURE_DECODES },
  // B1 heartbeat: every slice end and decode settle is a work event of its job (picture-decode.ts `progress`);
  // a slice over SLICE_CAP_MS is counted by its label in the job's timing (`done.overCap`, `longestLabel`).
  // Each run of a picture job goes to the link's trace too (`JobSlice`: the causal check per slice).
  onProgress: (kind, ms, info) => {
    if (info.label === 'picture-first') pictureSlices.first++;
    else if (info.label === 'picture-band') pictureSlices.band++;
    pictures.progress(info.key);
    pictures.slice(info.key, kind === 'slice' ? 'run' : 'decode', ms);
  },
});

/** The decode pool of a lane job: a picture's own, else the general one (design/29 §1.6 (B1), Track B). */
export function decodePoolOf(job: { kind: string }): string | undefined {
  return job.kind === 'picture' ? 'picture' : undefined;
}

/**
 * Queue a lane job that is not a B1 picture or fallback, with its span to the link once `watch` asked for spans
 * (`JobSpan`, ADR 0017 Q115.a: a decode outside the picture pool is attributed to its lane).
 */
export function push(j: LaneJob, kind: JobSpan['kind']): void {
  lanes.push({
    ...j,
    started: () => pictures.span('start', j.key, kind, j.chain),
    settled: (r) => {
      if (r.ran) pictures.span('end', j.key, kind, j.chain, r.cancelled);
    },
  });
}

/** Spin this thread for `ms` (test mode's `stall`, the watchdog's e2e): nothing else runs meanwhile. */
export function block(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    /* stalled on purpose */
  }
}

/** Track H (H2): the picture slices this thread ran ('picture-first', 'picture-band'), for test mode's readout. */
export const pictureSlices = { first: 0, band: 0 };
