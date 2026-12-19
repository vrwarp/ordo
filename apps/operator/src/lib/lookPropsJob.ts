/**
 * 0.16.0 SO-5: what a look preview adds to its ThumbJob, apart from the props drawing itself (`lookPropsSample.ts`,
 * which the thumbnail worker alone loads: it pulls the renderer's props model, which the compact path must not).
 */
import type { Look } from '@ordo/domain';
import { LOOK_PROPS_ON } from '@ordo/domain/serviceOrder.ts';

export type PropsSample = { now: number; timeZone: string; sample: 'preview'; logoMediaId?: string };

/** What a look preview adds to its ThumbJob: `props` only with `LOOK_PROPS_ON` (ordinary thumbnails never set it). */
export function lookPropsJob(
  _look: Look,
  now: number,
  timeZone: string,
  on: boolean = LOOK_PROPS_ON,
): { props?: PropsSample } {
  return on ? { props: { now, timeZone, sample: 'preview' } } : {};
}
