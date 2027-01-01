import type { Presentation, Slide, Theme } from '@ordo/domain';
import { autoInk } from '../../lib/autoInk.ts';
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
      // Near white or near black, for the theme's again when the background is changed back (`readableText.ts`).
      color: reads ? look.body : bg.kind === 'solid' ? autoInk('body', [bg.color]) : inkOn(bg),
      align: 'left',
      valign: 'top',
      transform: 'none',
    },
  };
}
