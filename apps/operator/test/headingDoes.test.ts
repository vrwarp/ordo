/** The line under a heading: what its section does, as the plan is now, and in a service as it was at Go live. */
import type { HeaderItem, Plan } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PlanItemRowContent } from '../src/components/PlanItemRow.tsx';

// As a plan made from a past service was stored before: with what the heading did that day.
const item: HeaderItem = {
  id: 'h',
  kind: 'header',
  title: 'Before',
  part: { typeId: 'part-before' },
  actions: [{ do: 'countdown', timer: { kind: 'countdownTo', timeOfDay: '01:52' } }],
};
const row = (plan: Pick<Plan, 'items' | 'serviceTime'>, running?: boolean) =>
  renderToStaticMarkup(
    createElement(PlanItemRowContent, {
      item: plan.items[0]!,
      index: 0,
      lookup: { presentation: () => undefined, media: () => undefined },
      plan,
      ...(running ? { running } : {}),
    }),
  );

it('goes by the plan while it is prepared', () => {
  expect(row({ items: [item] })).not.toContain('Countdown');
  expect(row({ items: [item], serviceTime: '10:30' })).toContain('Countdown to 10:30');
  const worship = { ...item, part: { typeId: 'part-worship' } };
  expect(row({ items: [worship], serviceTime: '10:30' })).not.toContain('Countdown');
});

it('goes by what the service runs from while it runs', () => {
  expect(row({ items: [item], serviceTime: '10:30' }, true)).toContain('Countdown to 01:52');
});
