import { describe, expect, it } from 'vitest';
import { LOOK_STAGE, type LiveState, type Look, type Output } from '@ordo/domain';
import { stagesWithoutTimer } from '../src/views/live/StageTimerCard.tsx';

const look = (id: string, elapsed: boolean): Look => ({
  ...LOOK_STAGE,
  id,
  layers: { ...LOOK_STAGE.layers, props: { ...LOOK_STAGE.layers.props, elapsed, countdown: false } },
});
const out = (id: string, lookId: string, more: Partial<Output> = {}) =>
  ({ id, name: id, kind: 'stage', enabled: true, lookId, ...more }) as Output;
const idle = {} as LiveState;
const names = (...a: Parameters<typeof stagesWithoutTimer>) => stagesWithoutTimer(...a).map((o) => o.name);

describe('stagesWithoutTimer', () => {
  const looks = [look('on', true), look('off', false)];
  it('names the stage screens when none of them shows the timer', () => {
    expect(
      names(idle, [out('Stage', 'off'), out('Main', 'on', { kind: 'screen' as Output['kind'] })], looks),
    ).toEqual(['Stage']);
    expect(names(idle, [out('A', 'off'), out('B', 'on')], looks)).toEqual([]);
    expect(names(idle, [out('A', 'off'), out('B', 'on', { enabled: false })], looks)).toEqual(['A']);
    expect(names(idle, [], looks)).toEqual([]);
  });
  it('goes by the looks the service began with', () => {
    const live = { resolved: { looks: [look('off', true)] } } as unknown as LiveState;
    expect(names(live, [out('A', 'off')], looks)).toEqual([]);
  });
});
