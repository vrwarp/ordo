/**
 * 0.16.0 SO-5: what a look preview adds to its ThumbJob, apart from the props drawing itself (`lookPropsSample.ts`,
 * which the thumbnail worker alone loads: it pulls the renderer's props model, which the compact path must not).
 */
import type { Look } from '@ordo/domain';
import { LOOK_PROPS_ON } from '@ordo/domain/serviceOrder.ts';

export type PropsSample = { now: number; timeZone: string; sample: 'preview'; logoMediaId?: string };

/**
 * What a look preview adds to its ThumbJob: `props` only with `LOOK_PROPS_ON` (ordinary thumbnails never set it), and,
 * when the look shows the venue logo and the logo's picture is known (`logo.hash`, its still), the logo's media id in
 * the sample and its picture in the job's `images`, so the worker draws it.
 */
export function lookPropsJob(
  look: Look,
  now: number,
  timeZone: string,
  logo?: { id: string; hash?: string },
  on: boolean = LOOK_PROPS_ON,
): { props?: PropsSample; images?: Record<string, string> } {
  if (!on) return {};
  const shown = look.layers.props.logo === true && logo?.hash ? logo : undefined;
  return {
    props: { now, timeZone, sample: 'preview', ...(shown ? { logoMediaId: shown.id } : {}) },
    ...(shown?.hash ? { images: { [shown.id]: shown.hash } } : {}),
  };
}
