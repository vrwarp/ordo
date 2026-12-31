import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmHost } from '../../components/Confirm.tsx';
import { dismissSheets, registerSheet, trackPresses } from '../../components/dialogEscape.ts';
import { ErrorBoundary, PageError } from '../../components/ErrorBoundary.tsx';
import { Toasts } from '../../components/Toasts.tsx';
import { UpdatingOverlay } from '../../components/UpdatingScreen.tsx';
import { type MessageKey, t } from '../../i18n/index.ts';
import { accessTo, mayEdit } from '../../lib/access.ts';
import { sessionEndedMessage } from '../../lib/hubStatus.ts';
import { thisIsPhone } from '../../lib/layout.ts';
import type { Route } from '../../lib/route.ts';
import { useDeckDrafts } from '../../state/deckDrafts.ts';
import { useLibrary } from '../../state/library.ts';
import { usePlaylistOutbox } from '../../state/playlistOutbox.ts';
import { looksOnly, useSession } from '../../state/session.ts';
import { SignInAgain } from '../LockCover.tsx';
import type { FrameProps } from '../RegularFrame.tsx';
import { Icon } from './icons.tsx';
import { FreshnessLine, LiveNowStrip } from './LiveNow.tsx';
import { MoreSheet } from './MoreSheet.tsx';
import { isDetail, screenKey, type Tab, tabOf } from './tabs.ts';
import { follow, goBack, saveScroll, scrollTopFor } from './trail.ts';

/** The header's title: the tab's name on a list, the plan's or presentation's name on a detail screen. */
function useTitle(route: Route): string {
  const detail = useLibrary((s) => {
    if (route.name === 'playlists' && route.id) return s.data.playlists.find((p) => p.id === route.id)?.name;
    if ((route.name === 'previews' || route.name === 'view') && route.id)
      return s.data.presentations.find((p) => p.id === route.id)?.title;
    return undefined;
  });
  if (detail !== undefined) return detail;
  const tab = tabOf(route);
  return tab ? t(`title.${tab}` as MessageKey) : '';
}

const TABS: { tab: Tab; href: string; label: MessageKey }[] = [
  { tab: 'plans', href: '#/playlists', label: 'tab.plans' },
  { tab: 'library', href: '#/library', label: 'tab.library' },
  { tab: 'media', href: '#/library/media', label: 'tab.media' },
];

/**
 * The compact frame (design/28 §2.2, decision 4): a phone's shell, in the compact chunk (src/pages.ts
 * `PAGES.compact`; the venue PC never fetches it). The top block (padded by the top safe area) holds the Live
 * now strip and the freshness line and the header, with Back on a detail screen; `.page` is the one scroller;
 * the tab bar (Plans, Library, Media, More) sits at the bottom, padded by the bottom safe area, and a detail
 * screen hides it. Toasts, the confirm sheet, the update overlay and the sign-in over an expired session as on
 * the regular frame, except that the sign-in closes every open sheet and is a layer of its own outside `#root`,
 * which turns inert behind it (a sheet made `#root` inert, and the sign-in drawn inside it took no taps).
 */
export function CompactFrame({ route, signedOut, fallback, body }: FrameProps) {
  const [more, setMore] = useState(false);
  const me = useSession((s) => s.me);
  const ended: MessageKey = me?.person
    ? 'signin.noAccess'
    : me?.accounts
      ? 'signin.endedAccount'
      : thisIsPhone()
        ? 'signin.endedPhone'
        : 'signin.ended';
  const detail = isDetail(route);
  const tab = tabOf(route);
  const title = useTitle(route);
  const deckDraftCount = useDeckDrafts((s) => Object.keys(s.rows ?? {}).length);
  const planDraftCount = usePlaylistOutbox((s) => Object.keys(s.entries).length);
  const pendingDrafts = deckDraftCount + planDraftCount;
  const pageRef = useRef<HTMLDivElement>(null);
  const activeScreenRef = useRef<string | undefined>(undefined);
  const routeKey = JSON.stringify(route);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key names the route
  useEffect(() => {
    follow(route);
  }, [routeKey]);
  // Restore the parent's scroll position when returning from a child detail screen (e.g. slide preview back
  // to the deck), and reset to the top on every other navigation (including stepping between preview slides).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key names the route
  useLayoutEffect(() => {
    const el = pageRef.current;
    const top = scrollTopFor(route);
    activeScreenRef.current = screenKey(route);
    if (el) {
      el.scrollTop = top;
      el.scrollLeft = 0;
    }
  }, [routeKey]);
  // A sheet gives focus back to the control it opened from; Safari does not focus a tapped button, so the
  // frame records presses (components/dialogEscape.ts).
  useEffect(() => trackPresses(), []);
  // The session ended: every sheet closes (More, the Live sheet, a media preview, a confirm), and the page
  // behind the sign-in is inert while it shows (unless this device runs the outputs: never on a phone).
  useEffect(() => {
    if (!signedOut) return;
    setMore(false);
    dismissSheets();
    return fallback ? undefined : registerSheet();
  }, [signedOut, fallback]);
  const previewId = route.name === 'previews' ? route.id : undefined;
  const previewSlideId = route.name === 'previews' ? route.slideId : undefined;
  const previewEditable = useLibrary((s) =>
    previewId ? mayEdit(accessTo(s.data, 'presentations', previewId)) : false,
  );
  const capped = useSession(looksOnly);
  const canEditPreview = !!previewId && previewEditable && !capped;

  return (
    <div className={`app compact-app app-route-${route.name}`}>
      {/* The words have the whole screen, and a bar of their own (views/words/). */}
      <div className="compact-top" hidden={route.name === 'edit'}>
        <LiveNowStrip />
        <FreshnessLine />
        <header className="compact-header" data-compact-header>
          {detail && (
            <button
              type="button"
              className="compact-back"
              data-back
              aria-label={t('back')}
              onClick={() => goBack(route)}
            >
              <Icon name="back" />
            </button>
          )}
          <h1 dir="auto">{title}</h1>
          {canEditPreview && previewId && (
            <a
              className="btn compact-header-edit"
              href={`#/edit/${encodeURIComponent(previewId)}`}
              data-preview-edit
              onClick={() => {
                if (previewSlideId) {
                  try {
                    sessionStorage.setItem(
                      'ordo.editSlide',
                      JSON.stringify({ id: previewId, slideId: previewSlideId }),
                    );
                  } catch {
                    /* private mode / quota */
                  }
                }
              }}
            >
              Edit
            </a>
          )}
        </header>
      </div>
      <div
        ref={pageRef}
        className={detail ? 'page compact-page detail' : 'page compact-page'}
        onScroll={(e) => {
          if (activeScreenRef.current === screenKey(route)) saveScroll(route, e.currentTarget.scrollTop);
        }}
      >
        <ErrorBoundary
          key={route.name}
          name={`page ${route.name}`}
          resetKey={routeKey}
          fallback={(retry) => <PageError route={route.name} retry={retry} />}
        >
          {body}
        </ErrorBoundary>
      </div>
      {!detail && (
        <nav className="tabbar" aria-label={t('tab.bar')}>
          {TABS.map((x) => (
            <a key={x.tab} href={x.href} className="tab" aria-current={tab === x.tab ? 'page' : undefined}>
              <Icon name={x.tab} />
              <span>{t(x.label)}</span>
            </a>
          ))}
          <button
            type="button"
            className="tab"
            aria-haspopup="dialog"
            aria-expanded={more}
            onClick={() => setMore(true)}
          >
            {pendingDrafts > 0 && (
              <span className="compact-tab-badge" data-more-badge={pendingDrafts} aria-hidden="true" />
            )}
            <Icon name="more" />
            <span>{t('tab.more')}</span>
          </button>
        </nav>
      )}
      <Toasts />
      <ConfirmHost />
      <UpdatingOverlay />
      {more && <MoreSheet onClose={() => setMore(false)} />}
      {signedOut &&
        createPortal(
          <div
            className={fallback ? 'signin-overlay nonmodal' : 'signin-overlay'}
            data-session-expired
            data-session-expired-mode={fallback ? 'fallback' : 'hub'}
          >
            <div className="banner" data-session-ended-text>
              {fallback ? sessionEndedMessage(true) : t(ended)}
            </div>
            <SignInAgain autoFocus={false} />
          </div>,
          document.body,
        )}
    </div>
  );
}
