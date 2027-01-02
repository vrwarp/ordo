/** The colours at the top of the Background dialog (design/15 "Editor"). */
import { Presentation, type Rgba, type Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK, plainBackdrop } from '../src/views/editor/ops/deckLook.ts';
import { type LayoutId, layoutSlide } from '../src/views/editor/ops/layouts.ts';
import { colorInPlace, colorThere, replaceBackground } from '../src/views/editor/ops/slides.ts';

const c = (r: number, g: number, b: number): Rgba => ({ r, g, b, a: 1 });
const WHITE = c(255, 255, 255);
const RED = c(200, 30, 30);
const made = (id: LayoutId) => layoutSlide(id, DEFAULT_LOOK, { title: 'T', body: 'B' });
const deck = (slides: Slide[]): Presentation =>
  Presentation.parse({
    id: 'd',
    rev: 1,
    title: 'D',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides }],
    arrangements: [],
    themeId: 't',
    archived: false,
    source: { kind: 'manual' },
  });
const first = (p: Presentation) => p.sections[0]!.slides[0]!;

describe('a colour from the Background dialog', () => {
  it('takes the place of a picture, and with "all" reaches the slides without one', () => {
    const p = replaceBackground(deck([made('title'), made('points')]), 'none', { id: 'm' }, 'slide');
    const withPicture = replaceBackground(p, first(p).id, { id: 'm', width: 10, height: 10 }, 'slide');
    expect(colorThere(withPicture, first(withPicture))).toEqual(c(0, 0, 0));
    const q = colorInPlace(withPicture, first(p).id, RED, 'all');
    for (const s of q.sections[0]!.slides) {
      expect(s.backgroundMediaId).toBeUndefined();
      expect(plainBackdrop(s)!.fill).toEqual(RED);
    }
    expect(colorThere(p, first(p))).toEqual(WHITE);
  });

  it('is not offered where it would not show', () => {
    const p = { ...deck([made('title')]), backgroundMediaId: 'm' };
    expect(colorThere(p, first(p))).toBeUndefined();
  });
});
