import {
  arrangedSections,
  type LiveState,
  type Look,
  type Presentation,
  type Slide,
  type Theme,
  withSongTitleSlide,
} from '@ordo/domain';

const KIND_ORDER: Record<Look['kind'], number> = { main: 0, lowerThird: 1, stream: 2, stage: 3, custom: 4 };

/** What each kind of look is for, under its name in the previews. */
export const LOOK_ROLE: Record<Look['kind'], string> = {
  main: 'Main screen',
  lowerThird: 'Lobby / overflow lower third',
  stream: 'Livestream key',
  stage: 'Stage display, with the next slide',
  custom: 'Custom look',
};

/** The looks to preview, main first, then lower third, stream key, stage and custom looks. */
export function previewLooks(looks: readonly Look[]): Look[] {
  return looks
    .map((l, i) => ({ l, i }))
    .sort((a, b) => KIND_ORDER[a.l.kind] - KIND_ORDER[b.l.kind] || a.i - b.i)
    .map((x) => x.l);
}

/** Every slide of a presentation in authoring order (with optional title slide materialized). */
export function flatSlides(
  p: Presentation,
  opts?: { themes?: readonly Theme[]; ccliLicense?: string },
): Slide[] {
  return withSongTitleSlide(p, opts).sections.flatMap((s) => s.slides);
}

/**
 * The slide to preview (the given one, else the first) and the one after it for the stage look. "Next"
 * follows the presentation's first arrangement (Verse 1, Chorus, Verse 2, Chorus…), as the stage display
 * does when the song is played through it, and skips hidden slides as Next does (design/27 §9); a slide
 * that repeats is taken at its first appearance. A playlist may name another arrangement, which the preview
 * cannot know.
 */
export function slideAndNext(
  p: Presentation,
  slideId?: string,
  opts?: { themes?: readonly Theme[]; ccliLicense?: string },
): { slide?: Slide; next?: Slide; index: number } {
  const effective = withSongTitleSlide(p, opts);
  const all = arrangedSections(effective).flatMap((s) => s.slides);
  let index = slideId ? all.findIndex((s) => s.id === slideId) : 0;
  if (index < 0) index = 0;
  return { slide: all[index], next: all.slice(index + 1).find((s) => !s.hidden), index };
}

/**
 * What the service runs behind a slide on air, which its presentation cannot tell: the background layer's media (a
 * playlist item's Background, one kept from the item before, none once cleared), and `Cue.backgroundOverride`.
 */
export interface OnAirBackground {
  mediaId?: string;
  override?: boolean;
}

/** What runs behind the live cue now. */
export function onAirBackground(state: LiveState): OnAirBackground {
  const cue = state.live === undefined ? undefined : state.cues[state.live];
  return {
    mediaId: state.layers.background.content?.mediaId,
    override: cue?.backgroundOverride === true,
  };
}

/**
 * The background media a look shows behind a slide: the one on air when given, else the slide's (or presentation's)
 * background, when the look's background layer is visible; else the look's holding image, else none.
 */
export function lookBackgroundId(
  look: Look,
  p: Presentation,
  slide: Slide,
  onAir?: OnAirBackground,
): string | undefined {
  if (!look.layers.background.visible) return look.holdingMediaId;
  return onAir ? onAir.mediaId : (slide.backgroundMediaId ?? p.backgroundMediaId);
}
