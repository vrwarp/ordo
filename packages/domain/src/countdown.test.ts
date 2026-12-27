import { describe, expect, it } from 'vitest';
import { countdownLabel, countdownRun, timerRun, timerTitle } from './countdown.ts';
import { CountdownSpec, Media, PlaylistItem, Slide } from './schemas.ts';

const MIN = 60_000;
const utc = (h: number, m = 0) => Date.UTC(2026, 11, 27, h, m);

describe('the run of a countdown', () => {
  it('is a length from the moment it came up', () => {
    expect(countdownRun({ lengthMs: 5 * MIN }, utc(9), 'UTC')).toEqual({
      targetMs: utc(9, 5),
      totalMs: 5 * MIN,
    });
  });

  it('goes to a time of day in the venue’s zone, and its length is what is left to it then', () => {
    expect(countdownRun({ timeOfDay: '10:00' }, utc(8, 30), 'Europe/Oslo')).toEqual({
      targetMs: utc(9),
      totalMs: 30 * MIN,
    });
  });

  it('is over for a time just past, and for tomorrow later on', () => {
    expect(countdownRun({ timeOfDay: '10:00' }, utc(10, 2), 'UTC').targetMs).toBe(utc(10));
    expect(countdownRun({ timeOfDay: '10:00' }, utc(12), 'UTC').targetMs).toBe(utc(34));
  });

  it('of a timer that counts up is none', () => {
    expect(timerRun({ kind: 'elapsed' }, utc(9), 'UTC')).toBeUndefined();
    expect(timerRun({ kind: 'countdownFor', lengthMs: MIN }, utc(9), 'UTC')!.targetMs).toBe(utc(9, 1));
    expect(timerRun({ kind: 'countdownTo', timeOfDay: '09:30' }, utc(9), 'UTC')!.totalMs).toBe(30 * MIN);
  });
});

it('says what it counts to in a few characters', () => {
  expect(countdownLabel({ lengthMs: 5 * MIN })).toBe('5:00');
  expect(countdownLabel({ lengthMs: 90 * MIN })).toBe('1:30:00');
  expect(countdownLabel({ lengthMs: 30_000 })).toBe('0:30');
  expect(countdownLabel({ timeOfDay: '09:30' })).toBe('until 9:30');
  expect(timerTitle({ kind: 'countdownFor', lengthMs: 10 * MIN })).toBe('Countdown, 10:00');
  expect(timerTitle({ kind: 'countdownTo', timeOfDay: '10:00' })).toBe('Countdown to 10:00');
});

describe('what is stored of a countdown', () => {
  const spec = { v: 1, scene: 'tide', seed: 1, lengthMs: MIN };
  const file = { hash: 'h', bytes: 1, mime: 'image/png', path: 'files/h' };
  const media = { id: 'm', name: 'Tide line', kind: 'image', original: file, state: 'ready' };

  it('has a length or a time of day, never both', () => {
    expect(CountdownSpec.safeParse(spec).success).toBe(true);
    expect(CountdownSpec.safeParse({ ...spec, timeOfDay: '10:00' }).success).toBe(false);
    expect(CountdownSpec.safeParse({ v: 1, scene: 'tide' }).success).toBe(false);
  });

  it('that does not read leaves the picture', () => {
    expect(Media.parse({ ...media, countdown: spec }).countdown).toEqual(spec);
    const damaged = Media.parse({ ...media, countdown: { ...spec, lengthMs: -5 } });
    expect(damaged.countdown).toBeUndefined();
    expect(damaged.name).toBe('Tide line');
  });

  it('on a slide or in a playlist never costs the slide or the item', () => {
    const slide = Slide.parse({ id: 's', backgroundMediaId: 'm', backgroundBefore: { mediaId: 7 } });
    expect(slide.backgroundBefore).toBeUndefined();
    expect(slide.backgroundMediaId).toBe('m');
    const timer = { kind: 'countdownFor', lengthMs: MIN };
    expect(PlaylistItem.parse({ id: 'i', kind: 'timer', timer, mediaId: 'm' })).toMatchObject({
      mediaId: 'm',
    });
    expect(PlaylistItem.parse({ id: 'i', kind: 'timer', timer, mediaId: 7 })).toEqual({
      id: 'i',
      kind: 'timer',
      timer,
    });
  });
});
