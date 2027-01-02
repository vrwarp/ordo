/** The editor's own state (what is open, and which view), as its page's parts set it. */
import type { Zoom } from '../zoom.ts';
import { type EditorUiState, setEditorUi } from '../editorStore.ts';
import type { InsertKindId } from '../insertKinds.ts';

export const LOOKS_OPEN_KEY = 'ordo.editor.looksOpen';
export function storedLooksOpen(): boolean | null {
  try {
    const v = localStorage.getItem(LOOKS_OPEN_KEY);
    return v === null ? null : v === '1';
  } catch {
    return null;
  }
}

export const setTab = (next: EditorUiState['tab']) => setEditorUi({ tab: next });
export const setDrawerOpen = (next: boolean) => setEditorUi({ drawerOpen: next });
/** A countdown or a sound is one slide's, never all those of a layout. */
export const NOT_ON_LAYOUTS: readonly InsertKindId[] = ['countdown', 'sound'];

/** A panel's tab as it is now: pressed while open, off with nothing to show. */
export type PanelTab = {
  id: EditorUiState['tab'];
  label: string;
  title: string;
  offTitle: string;
  on: boolean;
  off: boolean;
};
/** The drawer's panels, in the one order the top bar's tabs, its Panels menu and the drawer's own tabs use. */
export const PANEL_TABS = [
  {
    id: 'object',
    label: 'Object',
    title: 'Fine-tune the selected object',
    offTitle: 'Select an object on the slide first',
  },
  {
    id: 'slide',
    label: 'Slide',
    title: 'Slide background, sound and lighting',
    offTitle: 'Choose a slide first',
  },
  {
    id: 'motion',
    label: 'Motion',
    title: 'How the slide comes in and what moves on it',
    offTitle: 'Choose a slide first',
  },
  { id: 'presentation', label: 'Presentation', title: 'Presentation settings', offTitle: '' },
] as const;

/** Why the canvas's tools are off in the Lyric Script and the Speaker Notes view. */
export const OPEN_CANVAS = 'Open the slide canvas first';
export const setStageLens = (next: 'canvas' | string) => setEditorUi({ stageLens: next });
export const setSongMode = (next: 'reflow' | 'canvas' | null) => setEditorUi({ songMode: next });
export const setDeckMode = (next: 'canvas' | 'notes') => setEditorUi({ deckMode: next });
export const setNotesDockOpen = (next: boolean | null | ((prev: boolean | null) => boolean | null)) =>
  setEditorUi((prev) => ({
    notesDockOpen: typeof next === 'function' ? next(prev.notesDockOpen) : next,
  }));
export const setZoom = (next: Zoom) => setEditorUi({ zoom: next });
