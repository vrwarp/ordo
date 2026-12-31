import { goBackOr, pushHistoryLayer } from '@ordo/client/historyLayers.ts';
import type { MouseEvent } from 'react';
import { useEffect, useRef } from 'react';

/**
 * Push a browser history layer while `active` is true so that native/browser Back
 * invokes `onBack` instead of leaving the current page.
 */
export function useHistoryLayer(active: boolean, onBack: (() => void) | undefined): void {
  const cb = useRef(onBack);
  cb.current = onBack;
  const enabled = active && !!onBack;
  useEffect(() => {
    if (!enabled) return;
    return pushHistoryLayer(() => cb.current?.());
  }, [enabled]);
}

/**
 * Click handler for an in-app `<a href={fallbackHash}>` Back link: uses `history.back()`
 * when the user arrived from another screen in this session, falling back to `fallbackHash`
 * on deep links / reloads, while preserving cmd/ctrl/shift/middle-click for opening in a new tab.
 */
export function onBackLinkClick(fallbackHash: string) {
  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    goBackOr(fallbackHash);
  };
}
