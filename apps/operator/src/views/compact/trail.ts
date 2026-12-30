import type { Route } from '../../lib/route.ts';
import { navigate } from '../../useRoute.ts';
import { backTarget, isBackToParent, nextTrail, screenKey, type Trail } from './tabs.ts';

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

/**
 * Scroll position of each compact screen, kept across re-renders and remounts alongside the trail:
 * returning from a child detail screen (e.g. slide preview back to the deck) restores the parent's scroll
 * position, while stepping between preview slides or opening a screen forward starts at the top.
 */
const savedScroll = new Map<string, number>();
let lastScrollRoute: Route | undefined;
let lastScrollRouteKey: string | undefined;
let lastScrollTarget = 0;

export function saveScroll(route: Route, top: number): void {
  if (route.name === 'previews') return;
  savedScroll.set(screenKey(route), top);
}

export function scrollTopFor(route: Route): number {
  const routeKey = JSON.stringify(route);
  if (routeKey === lastScrollRouteKey) return lastScrollTarget;
  const key = screenKey(route);
  const target = isBackToParent(lastScrollRoute, route) ? (savedScroll.get(key) ?? 0) : 0;
  if (target === 0 && !isBackToParent(lastScrollRoute, route)) savedScroll.delete(key);
  lastScrollRoute = route;
  lastScrollRouteKey = routeKey;
  lastScrollTarget = target;
  return target;
}

export function resetScrollForTests(): void {
  savedScroll.clear();
  lastScrollRoute = undefined;
  lastScrollRouteKey = undefined;
  lastScrollTarget = 0;
}
