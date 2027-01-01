import {
  DEFAULT_THEME,
  type DeckLook,
  newId,
  type Presentation,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import { deckTheme } from '../../views/editor/deckTheme.ts';
import { readableOutline } from '../../views/editor/textContrast.ts';

const BOX = { x: 120, y: 200, w: 1680, h: 680, rotation: 0 };

/**
 * The text box that a guest's words go into on a slide without one (SharedDeck.tsx): the font and colour of a new text box
 * in the editor. Over a picture, where no colour surely reads, the words get the outline that "Fix" gives there.
 * `slide` is the slide as the link shows it, and `look` the one the hub names for it. Loaded when the words are saved.
 */
export function newWords(
  text: string,
  slide: Slide,
  deck: { slides: Slide[]; backgroundMediaId?: string },
  look: DeckLook | undefined,
): TextObject {
  const p = {
    meta: { tags: [], ...(look ? { look } : {}) },
    ...(deck.backgroundMediaId ? { backgroundMediaId: deck.backgroundMediaId } : {}),
    sections: [{ id: 'shared', label: '', short: '', slides: deck.slides }],
  } as unknown as Presentation;
  const style: TextObject['style'] = {
    ...deckTheme(DEFAULT_THEME, p, slide).textBoxDefaults,
    align: 'center',
    valign: 'middle',
  };
  return {
    id: newId(),
    type: 'text',
    text,
    box: BOX,
    opacity: 1,
    style: overPicture(p, slide) ? { ...style, outline: readableOutline(style) } : style,
  };
}

/** Whether a picture lies under any part of the box. */
function overPicture(p: Presentation, s: Slide): boolean {
  const background = s.backgroundMediaId ?? (s.clearBackground ? undefined : p.backgroundMediaId);
  if (background || s.imported?.imageMediaId || s.pptx?.show === 'picture') return true;
  return s.objects.some(
    ({ type, box: b }) =>
      type === 'image' &&
      b.x < BOX.x + BOX.w &&
      b.x + b.w > BOX.x &&
      b.y < BOX.y + BOX.h &&
      b.y + b.h > BOX.y,
  );
}
