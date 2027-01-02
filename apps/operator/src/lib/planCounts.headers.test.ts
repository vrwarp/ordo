/**
 * 0.16.0 SO-1 deepen: a header is a divider, not a service item. The readiness check calls a plan of headers only
 * empty, and the compact plan row counts the items that are not headers ("Sun 22 Nov · 2 items"). A plan without
 * headers reads exactly as in 0.15.0.
 */
import type { Plan, PlanItem } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { serviceItemCount } from './planItems.ts';
import { computePlanReadiness } from './plans.ts';

const pl = (items: PlanItem[]): Plan => ({ id: 'pl', rev: 1, name: 'Sunday', items });
const h = (id: string): PlanItem => ({ id, kind: 'header', title: id });
const a = (id: string): PlanItem => ({ id, kind: 'trigger', title: '', actions: [] });

describe('headers are not counted as service items (SO-1)', () => {
  it('a plan of headers only is empty for the readiness check', () => {
    expect(computePlanReadiness(pl([h('Worship'), h('Message')]), [], [], {})).toEqual([
      { level: 'warn', text: 'Plan is empty' },
    ]);
  });
  it('a header beside an item: the check runs on the item (not empty)', () => {
    expect(computePlanReadiness(pl([h('Worship'), a('x')]), [], [], {})).toEqual(
      computePlanReadiness(pl([a('x')]), [], [], {}),
    );
  });
  it('the item count leaves headers out; without headers it is the length', () => {
    expect(serviceItemCount([h('a'), a('x'), h('b'), a('y')])).toBe(2);
    expect(serviceItemCount([a('x'), a('y'), a('z')])).toBe(3);
    expect(serviceItemCount([])).toBe(0);
  });
});
