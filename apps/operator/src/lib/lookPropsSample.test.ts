/** 0.16.0 SO-5: the props a look preview draws, at a sample instant. */
import { LOOK_LOWER_THIRD, LOOK_MAIN, LOOK_STAGE, type Look } from '@ordo/domain';
import { LOOK_PROPS_ON } from '@ordo/domain/serviceOrder.ts';
import { propBox } from '@ordo/renderer';
import { describe, expect, it } from 'vitest';
import { lookPropsJob } from './lookPropsJob.ts';
import { samplePropsModel } from './lookPropsSample.ts';

const now = Date.UTC(2026, 11, 20, 9, 55, 0);
const sample = { now, timeZone: 'UTC', sample: 'preview' as const };

describe('look preview props (SO-5)', () => {
  it('a stage look draws its clock at its clock box', () => {
    const look = {
      ...LOOK_STAGE,
      layers: { ...LOOK_STAGE.layers, props: { ...LOOK_STAGE.layers.props, clock: true } },
    };
    const m = samplePropsModel(look, sample);
    const clock = m.items.find((i) => i.id === 'clock');
    expect(clock?.box).toEqual(propBox('clock', look).box);
  });
  it('a countdown shows 5:00', () => {
    const counting = (look: Look) =>
      samplePropsModel(
        { ...look, layers: { ...look.layers, props: { ...look.layers.props, countdown: true } } },
        sample,
      ).items.find((i) => i.id === 'countdown')?.text;
    expect(counting(LOOK_MAIN)).toMatch(/^5:00$|^05:00$/);
    // That countdown is the audience's: the stage has a timer of its own (design/16).
    expect(counting(LOOK_STAGE)).toBeUndefined();
  });
  it('a sample message only when the look shows messages', () => {
    const on = {
      ...LOOK_MAIN,
      layers: { ...LOOK_MAIN.layers, props: { ...LOOK_MAIN.layers.props, messages: true } },
    };
    const off = {
      ...LOOK_MAIN,
      layers: { ...LOOK_MAIN.layers, props: { ...LOOK_MAIN.layers.props, messages: false } },
    };
    expect(samplePropsModel(on, sample).items.some((i) => i.id === 'message')).toBe(true);
    expect(samplePropsModel(off, sample).items.some((i) => i.id === 'message')).toBe(false);
  });
  it('the preview job carries props only with the switch (a job without them renders as 0.15.0)', () => {
    expect(lookPropsJob(LOOK_LOWER_THIRD, now, 'UTC')).toEqual(
      LOOK_PROPS_ON ? { props: { now, timeZone: 'UTC', sample: 'preview' } } : {},
    );
  });
});
