import { Component, type ErrorInfo, type ReactNode } from 'react';
import { log } from '../services/log.ts';
import { thisApp } from '../state/session.ts';

/*
 * A render error kept to the part of the page it happened in (design/15 "Errors"): without a boundary React
 * unmounts the whole operator window on any render error, the navigation and the live controls with it. The
 * editor puts one around its canvas, its panels and its previews (an object no drawer expected must cost a
 * volunteer that pane, never the service), and the app one around each page.
 */

export type ErrorBoundaryProps = {
  /** What it guards, for the log line ('editor canvas'). */
  name: string;
  /** What shows instead of the children after an error: `retry` draws them again. */
  fallback: (retry: () => void) => ReactNode;
  /** A new value (the open slide, the draft after an undo, the page) draws the children again. */
  resetKey?: unknown;
  children?: ReactNode;
};

type State = { failed: boolean; key: unknown };

export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  override state: State = { failed: false, key: undefined };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: ErrorBoundaryProps, state: State): Partial<State> | null {
    return Object.is(props.resetKey, state.key) ? null : { key: props.resetKey, failed: false };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const what = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const where = (info.componentStack ?? '').trim().split('\n')[0]?.trim() ?? '';
    log('error', `${this.props.name}: ${what}${where ? ` (${where})` : ''}`);
  }

  readonly retry = (): void => {
    this.setState({ failed: false });
  };

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback(this.retry) : (this.props.children ?? null);
  }
}

/** What a page's error adds when Try again held back from reloading because a service runs (PageHost). */
export const PAGE_HELD_TEXT =
  'While a service is running, ordo won’t reload this window so the screens and keyboard controls keep working. Press “Try again” once the service has ended.';

/** The same in Decks, where a show runs from the page. */
export const SHOW_HELD_TEXT =
  'While you’re presenting, Decks won’t reload this page, so that your show goes on. Press “Try again” once you’ve ended it.';

/** What an error stands for, when not a page with the menu above it: a window over one, or a page on its own (a link's, a phone's editor). */
export type PagePart = 'window' | 'alone';

/** Decks has no menu to point to: a page's error leads back to the decks, where there is somewhere to go back to. */
function decksWords(route: string, part: PagePart | undefined): { text: string; back: boolean } {
  if (part === 'window')
    return { text: 'This window couldn’t be shown. Press “Try again”, or close it.', back: false };
  if (part === 'alone' || route === 'home')
    return {
      text: 'This page couldn’t be shown. Check your connection, then press “Try again”.',
      back: false,
    };
  return { text: 'This page couldn’t be shown. Press “Try again”, or go back to your decks.', back: true };
}

/**
 * The fallback of a page (the app's boundary around each route): 'Try again' first. On the Live page the live
 * controls are the page itself, so it says what still works there (the screens, the keys and pedals) instead
 * of pointing to the menu, which leads away from them (the 2026-11-13 review). The sign-in has no menu at all. `held`: the last Try again could
 * not load the page and did not reload it because a service runs from this window; it says so, rather than
 * leaving the card unchanged.
 */
export function PageError(props: { route: string; retry: () => void; held?: boolean; part?: PagePart }) {
  const live = props.route === 'live';
  const decks =
    thisApp() === 'decks' && props.route !== 'signin' ? decksWords(props.route, props.part) : undefined;
  return (
    <div className="center">
      <div className="banner red col" role="alert" data-page-error={props.route} style={{ gap: 8 }}>
        <span>
          {live
            ? 'The Live page couldn’t be shown. The screens keep showing what’s live, and the keyboard and pedals still work. Press “Try again”.'
            : props.route === 'signin'
              ? 'The sign-in page couldn’t be loaded. The screens aren’t affected. Check your connection, then press “Try again”.'
              : decks
                ? decks.text
                : props.part === 'window'
                  ? 'This window couldn’t be shown. The screens and live controls aren’t affected. Press “Try again”, or close it.'
                  : props.part === 'alone'
                    ? 'This page couldn’t be shown. The screens and live controls aren’t affected. Check your connection, then press “Try again”.'
                    : 'This page couldn’t be shown. The screens and live controls aren’t affected. Use the menu above to continue.'}
        </span>
        {props.held && <span data-page-held>{decks ? SHOW_HELD_TEXT : PAGE_HELD_TEXT}</span>}
        <button type="button" className="small" onClick={props.retry}>
          Try again
        </button>
        {decks?.back && <a href="#/">Back to decks</a>}
      </div>
    </div>
  );
}

/** The fallback of an editor pane: what happened, that the screens are not affected, and a way back. */
export function PaneError(props: { what: string; retry: () => void; undo?: () => void }) {
  return (
    <div className="banner red col" role="alert" data-pane-error style={{ gap: 8, margin: 8 }}>
      <span>
        {props.what} could not be shown. The screens and the live controls are not affected. Undo the last
        change or open another slide, then try again.
      </span>
      <span className="row" style={{ gap: 6 }}>
        <button type="button" className="small" onClick={props.retry}>
          Try again
        </button>
        {props.undo && (
          <button type="button" className="small" onClick={props.undo}>
            Undo
          </button>
        )}
      </span>
    </div>
  );
}
