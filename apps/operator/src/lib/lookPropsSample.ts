/**
 * 0.16.0 SO-5 (`LOOK_PROPS_ON`): the props a look preview draws over the slide, at a fixed sample instant, so a
 * volunteer sees where the clock, countdown, elapsed time, message and logo sit. A synthetic live state (countdown
 * "5:00", elapsed 0:00, a sample message only if the look shows messages, the logo when the look has one) through
 * the outputs' own `propsModel`; pure, so the thumbnail worker and its tests share it.
 */
import type { LiveState, Look } from '@ordo/domain';
import { LOOK_PROPS_ON } from '@ordo/domain/serviceOrder.ts';
import { type PropsModel, propsModel } from '@ordo/renderer';

export type PropsSample = { now: number; timeZone: string; sample: 'preview'; logoMediaId?: string };

const pad = (n: number) => String(n).padStart(2, '0');

/** The synthetic live state of a look preview's props at `now`. */
export function samplePropsState(look: Look, now: number, timeZone: string): LiveState {
  // The countdown target: five minutes after `now`, as a time of day in the venue's zone.
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .formatToParts(new Date(now + 5 * 60_000))
    .reduce<Record<string, string>>((o, p) => {
      o[p.type] = p.value;
      return o;
    }, {});
  const timeOfDay = `${pad(Number(parts.hour) % 24)}:${pad(Number(parts.minute))}`;
  const idle = { content: null, seq: 0, at: 0 };
  return {
    seq: 1,
    mode: 'live',
    cues: [],
    audio: idle,
    layers: { background: idle, slide: idle, lowerThird: idle, media: idle },
    black: false,
    props: { logo: look.layers.props.logo, countdownTimerId: 'preview-countdown', seq: 1, at: 0 },
    timers: {
      'preview-countdown': {
        id: 'preview-countdown',
        spec: { kind: 'countdownTo', timeOfDay },
        running: true,
        startedAt: now,
      },
      'preview-elapsed': { id: 'preview-elapsed', spec: { kind: 'elapsed' }, running: true, startedAt: now },
    },
    messages: look.layers.props.messages ? [{ id: 'preview-message', text: 'Message', sentAt: now }] : [],
  } as LiveState;
}

/** The props model a look preview draws (`rasterProps` over the slide); `empty` when the look shows none. */
export function samplePropsModel(look: Look, s: PropsSample): PropsModel {
  return propsModel(samplePropsState(look, s.now, s.timeZone), look, {
    now: s.now,
    timeZone: s.timeZone,
    clock24h: false,
    ...(s.logoMediaId ? { logoMediaId: s.logoMediaId } : {}),
  });
}

/** What a look preview adds to its ThumbJob: `props` only with `LOOK_PROPS_ON` (ordinary thumbnails never set it). */
export function lookPropsJob(
  _look: Look,
  now: number,
  timeZone: string,
  on: boolean = LOOK_PROPS_ON,
): { props?: PropsSample } {
  return on ? { props: { now, timeZone, sample: 'preview' } } : {};
}
