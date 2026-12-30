import { hubNow } from '@ordo/client';
import { type Media, type Presentation, deckIdsOf } from '@ordo/domain';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLibrary } from './state/library.ts';
import { thisIsPhone } from './lib/layout.ts';
import { mediaUsedIn } from './lib/mediaUse.ts';
import { isShowPlaylist } from './lib/show.ts';
import { useVenueLive } from './lib/venueLive.ts';
import { useLive } from './state/live.ts';
import { capOf, looksOnly, useSession } from './state/session.ts';

/** A phone (on either layout) or a capped session: it opens only the pages `compactRedirect` leaves it. */
export function useRestricted(): boolean {
  const cap = useSession((s) => capOf(s.me));
  const looks = useSession(looksOnly);
  return thisIsPhone() || cap !== 'full' || looks;
}

/** Re-render every `ms` and return hub time. */
export function useHubNow(ms = 1000): number {
  const [, setT] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setT((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return hubNow();
}

/** Whether the browser says this device has a network. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (changed) => {
      window.addEventListener('online', changed);
      window.addEventListener('offline', changed);
      return () => {
        window.removeEventListener('online', changed);
        window.removeEventListener('offline', changed);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

/** True once the element has scrolled into view (stays true). */
export function useVisible<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [vis, setVis] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || vis) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVis(true);
      return;
    }
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setVis(true);
          io.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [vis]);
  return [ref, vis];
}

/**
 * Ref for a persistent scroll container whose content switches when `key` changes (a route,
 * selected slide, settings page, or detail item): snaps scroll back to the top before paint.
 */
export function useResetScroll<T extends HTMLElement = HTMLDivElement>(
  key: unknown,
): React.RefObject<T | null> {
  const ref = useRef<T>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the caller's reset trigger
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    }
  }, [key]);
  return ref;
}

/** Media lookup preferring the live resolved copy, then the library. */
export function useMediaLookup(): (id: string) => Media | undefined {
  const media = useLibrary((s) => s.data.media);
  const resolved = useLive((s) => s.state.resolved);
  return useMemo(() => {
    const map = new Map(media.map((m) => [m.id, m]));
    return (id: string) => resolved?.media[id] ?? map.get(id);
  }, [media, resolved]);
}

export function usePresentationLookup(): (id: string) => Presentation | undefined {
  const list = useLibrary((s) => s.data.presentations);
  return useMemo(() => {
    const map = new Map(list.map((p) => [p.id, p]));
    return (id: string) => map.get(id);
  }, [list]);
}

/**
 * The presentations the service that runs shows a version of (design/39 §6): they can be edited, for next time. An edit-profile device (an iPad) learns the venue's
 * live playlist by polling (lib/venueLive.ts); the venue PC's store stays empty.
 */
export function useLiveIds(): Set<string> {
  const resolved = useLive((s) => (s.state.mode === 'live' ? s.state.resolved : undefined));
  const venue = useVenueLive((s) => s.live);
  return useMemo(() => {
    const ids = new Set<string>(venue?.presentationIds);
    if (!resolved || isShowPlaylist(resolved.playlist.id)) return ids;
    for (const id of deckIdsOf(resolved.playlist)) ids.add(id);
    return ids;
  }, [resolved, venue]);
}

/**
 * The media the live playlist uses (backgrounds, items, audio). An iPad
 * knows only which documents are live, and reads the media out of those.
 */
export function useLiveMediaIds(): Set<string> {
  const resolved = useLive((s) => (s.state.mode === 'live' ? s.state.resolved : undefined));
  const venue = useVenueLive((s) => s.live);
  const { media, playlists, presentations } = useLibrary((s) => s.data);
  return useMemo(() => {
    if (resolved || !venue) return new Set(Object.keys(resolved?.media ?? {}));
    const ids = new Set(venue.presentationIds);
    return new Set(
      mediaUsedIn(media, [
        ...playlists.filter((p) => p.id === venue.playlistId),
        ...presentations.filter((p) => ids.has(p.id)),
      ]),
    );
  }, [resolved, venue, media, playlists, presentations]);
}

export function useLivePlaylistId(): string | undefined {
  const own = useLive((s) => (s.state.mode === 'live' ? s.state.resolved?.playlist.id : undefined));
  const venue = useVenueLive((s) => s.live?.playlistId);
  return isShowPlaylist(own) ? venue : (own ?? venue);
}
