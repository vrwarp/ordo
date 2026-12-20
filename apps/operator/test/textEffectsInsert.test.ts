/**
 * ed1 EO-8 (`TEXT_EFFECTS_MENU_ON`): after the palette's "WordArt" inserts a text box, its effects show in one
 * predictable place. With the floating bar shown, the bar's Effects menu opens (no panel is opened); with the
 * Object panel open (the bar hidden), the panel's Look group opens for the box and no menu request is left pending
 * (it would pop the menu open later, when the panel closes). Red first.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  afterTextEffectsInsert,
  requestEffectsMenu,
  useEffectsMenu,
} from '../src/views/editor/effectsMenuState.ts';
import { resetPanelFolds, usePanelFolds } from '../src/views/editor/panelFolds.ts';

beforeEach(() => {
  resetPanelFolds();
  requestEffectsMenu(undefined);
});

describe('where a new WordArt box shows its effects (EO-8)', () => {
  it('the bar shown: its Effects menu opens, the panel is left alone', () => {
    let shown = 0;
    afterTextEffectsInsert('w1', true, () => shown++);
    expect(useEffectsMenu.getState().openFor).toBe('w1');
    expect(shown).toBe(0);
    expect(usePanelFolds.getState().folds.w1?.look).toBeUndefined();
  });
  it('the Object panel open (the bar hidden): its Look group opens, no menu request left pending', () => {
    let shown = 0;
    afterTextEffectsInsert('w2', false, () => shown++);
    expect(shown).toBe(1);
    expect(usePanelFolds.getState().folds.w2?.look).toBe(true);
    expect(useEffectsMenu.getState().openFor).toBeUndefined();
  });
});
