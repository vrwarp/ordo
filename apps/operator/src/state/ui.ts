import { create } from 'zustand';

/** Per-device UI state, persisted to localStorage (design/15). */
export type UiState = {
  selectedPlaylistId?: string;
  /** Playlist item shown in the slide grid (index into the playlist). */
  viewItemIndex?: number;
  /** Explicit programmatic scroll target requested by user action (e.g. clicking playlist item). */
  scrollToItem?: { index: number; req: number };
  /** Follow the live item in the slide grid. */
  followLive: boolean;
  /** Single click on a slide goes live (ProPresenter style) instead of arming it. */
  clickToGo: boolean;
  thumbSize: number;
  libraryFolderId?: string | null;
  /** What the library's list was searched for, its tag, "Without a chart" and the row chosen: there again on coming back. */
  libraryQuery: string;
  libraryTag?: string;
  libraryBare: boolean;
  librarySelectedId?: string;
  showDiagnostics: boolean;
  /** "Find a song" is open on the Live page. */
  finding?: boolean;
  /** The window of the Bible passage is. */
  bible?: boolean;
  /** Master gain before mute, to restore on unmute. */
  unmuteDb?: number;
  recentMessages: string[];
  messageTtlMs: number;
  /** The stage timer's length and warning as last set. */
  stageTimerMs: number;
  stageTimerWarn: boolean;
};

const KEY = 'ordo.op.ui';
const defaults: UiState = {
  libraryQuery: '',
  libraryBare: false,
  followLive: true,
  clickToGo: false,
  thumbSize: 200,
  showDiagnostics: false,
  recentMessages: [],
  messageTtlMs: 0,
  stageTimerMs: 35 * 60_000,
  stageTimerWarn: true,
};

function load(): UiState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults, ...(JSON.parse(raw) as Partial<UiState>) };
  } catch {
    /* ignore */
  }
  return defaults;
}

export const useUi = create<UiState>(() => load());

let saveTimer: ReturnType<typeof setTimeout> | undefined;
useUi.subscribe((s) => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const {
        scrollToItem: _,
        finding: _f,
        bible: _bible,
        libraryQuery: _q,
        libraryTag: _t,
        libraryBare: _b,
        librarySelectedId: _s,
        ...persistable
      } = s;
      localStorage.setItem(KEY, JSON.stringify(persistable));
    } catch {
      /* ignore */
    }
  }, 200);
});

export function setUi(patch: Partial<UiState>): void {
  useUi.setState(patch);
}

/** A presentation just made: the library's list shows it on coming back, not what was searched for before. */
export function showInLibrary(id: string): void {
  setUi({ libraryQuery: '', libraryTag: undefined, libraryBare: false, librarySelectedId: id });
}

let scrollReqId = 0;
export function requestScrollToPlaylistItem(index: number): void {
  useUi.setState({
    viewItemIndex: index,
    followLive: false,
    scrollToItem: { index, req: ++scrollReqId },
  });
}

if (typeof window !== 'undefined') {
  const w = window as unknown as { __ordo?: Record<string, unknown> };
  w.__ordo ??= {};
  w.__ordo.ui = useUi;
  w.__ordo.setUi = setUi;
}

export function rememberMessage(text: string): void {
  const t = text.trim();
  if (!t) return;
  useUi.setState((s) => ({ recentMessages: [t, ...s.recentMessages.filter((x) => x !== t)].slice(0, 5) }));
}
