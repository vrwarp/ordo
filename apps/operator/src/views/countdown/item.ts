import {
  type CountdownSpec,
  type Media,
  newId,
  type PlaylistItem,
  type TimerSpec,
  withStageTimerLike,
} from '@ordo/domain';
import type { When } from './when.tsx';

type TimerItem = Extract<PlaylistItem, { kind: 'timer' }>;
type Counts = Exclude<TimerSpec, { kind: 'elapsed' }>;

/** The playlist timer that counts `when`, with what the item it replaces said beside that. */
export function timerFor(when: When | CountdownSpec, was?: TimerSpec): Counts {
  const { label } = was ?? {};
  const { preset, corner } = was && was.kind !== 'elapsed' ? was : {};
  return {
    ...(when.lengthMs === undefined
      ? { kind: 'countdownTo', timeOfDay: when.timeOfDay ?? '10:00' }
      : { kind: 'countdownFor', lengthMs: when.lengthMs }),
    ...(label ? { label } : {}),
    ...(preset ? { preset } : {}),
    ...(corner ? { corner } : {}),
  } as Counts;
}

/** What a playlist's timer counts; undefined for one that counts up. */
export const whenOfTimer = (t: TimerSpec): When | undefined =>
  t.kind === 'elapsed'
    ? undefined
    : t.kind === 'countdownFor'
      ? { lengthMs: t.lengthMs }
      : { timeOfDay: t.timeOfDay };

/** A new item for a countdown that fills the screens (design/38). */
export const countdownItem = (
  m: Pick<Media, 'id'> & { countdown?: CountdownSpec },
  label?: string,
): TimerItem =>
  withStageTimerLike<TimerItem>({
    id: newId(),
    kind: 'timer',
    timer: timerFor(m.countdown ?? { lengthMs: 300_000 }, label ? { kind: 'elapsed', label } : undefined),
    mediaId: m.id,
  });
