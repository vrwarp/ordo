import type { Route } from '../../lib/route.ts';
import { navigate } from '../../useRoute.ts';
import { backTarget, nextTrail, type Trail } from './tabs.ts';

/**
 * The previous screen, kept across re-renders and remounts of the frame (a session refresh remounts it): Back is the
 * browser's own back when that screen is the one it leads to (tabs.ts).
 */
let trail: Trail = {};

export function follow(route: Route): void {
  trail = nextTrail(trail, route);
}

export function goBack(route: Route): void {
  const target = backTarget(route, trail.previous);
  if (target === 'history') history.back();
  else navigate(target, { replace: true });
}
