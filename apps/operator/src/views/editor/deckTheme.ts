import type { Presentation, Slide, Theme } from '@ordo/domain';
import { newSlideLook } from './ops/deckLook.ts';
import { newInk } from './ops/readableText.ts';

/** The theme as Decks inserts with it: a new text box is in its slide's theme and can be read on the slide. */
export function deckTheme(theme: Theme, p: Presentation, slide: Slide | undefined): Theme {
  const look = newSlideLook(p, slide);
  const { outline: _o, shadow: _s, ...style } = theme.textBoxDefaults;
  return {
    ...theme,
    textBoxDefaults: {
      ...style,
      fontFamily: look.bodyFont,
      fontWeight: 400,
      color: slide ? newInk(p, slide) : look.body,
      align: 'left',
      valign: 'top',
      transform: 'none',
    },
  };
}
