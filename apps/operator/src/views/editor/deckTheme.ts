import type { Presentation, Slide, Theme } from '@ordo/domain';
import { newSlideLook } from './ops/deckLook.ts';
import { contrastRatio } from './pickDeckColour.ts';
import { inkOn, insertBackground } from './shapeInsert.ts';

/** The theme as Decks inserts with it: a new text box is in its slide's theme and can be read on the slide. */
export function deckTheme(theme: Theme, p: Presentation, slide: Slide | undefined): Theme {
  const look = newSlideLook(p, slide);
  const { outline: _o, shadow: _s, ...style } = theme.textBoxDefaults;
  const bg = slide && insertBackground(p, slide);
  const reads = !bg || (bg.kind === 'solid' && contrastRatio(look.body, bg.color) >= 4.5);
  return {
    ...theme,
    textBoxDefaults: {
      ...style,
      fontFamily: look.bodyFont,
      fontWeight: 400,
      color: reads ? look.body : inkOn(bg),
      align: 'left',
      valign: 'top',
      transform: 'none',
    },
  };
}
