import { create } from 'zustand';

/**
 * ed1 EO-8: which text object's bar Effects menu should open by itself (after the palette's "WordArt" found Text
 * and inserted a text box with effects). In the editor chunk; the menu (TextEffectsBar.tsx) loads with the parts.
 */
export const useEffectsMenu = create<{ openFor?: string }>(() => ({}));
export function requestEffectsMenu(id: string | undefined): void {
  useEffectsMenu.setState({ openFor: id });
}
