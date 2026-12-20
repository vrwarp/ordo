import { create } from 'zustand';
import { openPanelSection } from './panelFolds.ts';

/**
 * ed1 EO-8: which text object's bar Effects menu should open by itself (after the palette's "WordArt" found Text
 * and inserted a text box with effects). In the editor chunk; the menu (TextEffectsBar.tsx) loads with the parts.
 */
export const useEffectsMenu = create<{ openFor?: string }>(() => ({}));
export function requestEffectsMenu(id: string | undefined): void {
  useEffectsMenu.setState({ openFor: id });
}

/**
 * After the palette's "WordArt" inserted text box `id`: where its effects show. With the floating bar shown, the
 * bar's Effects menu opens; otherwise (the Object panel open, or a coarse pointer, which has no floating bar) the
 * Object panel shows the box with its Look group open (`showPanel` opens it) and no menu request is left pending
 * to pop open later.
 */
export function afterTextEffectsInsert(id: string, barShown: boolean, showPanel: () => void): void {
  if (barShown) {
    requestEffectsMenu(id);
    return;
  }
  requestEffectsMenu(undefined);
  openPanelSection(id, 'look');
  showPanel();
}
