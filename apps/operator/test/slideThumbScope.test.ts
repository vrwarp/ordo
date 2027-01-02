import { expandCues, type Plan, Presentation } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

/**
 * B3 embedded fonts: the live slide grid's and the plan editor's thumbnails name their presentation, so the thumbnail worker draws a deck's
 * slides with its own embedded faces (`thumbs.scopeOf`), as the editor, the bake and the outputs do.
 */
const asked: (string | undefined)[] = [];
vi.mock('../src/services/thumbs.ts', async (orig) => {
  const real = await orig<typeof import('../src/services/thumbs.ts')>();
  return {
    ...real,
    useThumb: (_slide: unknown, opts: { presentationId?: string }) => {
      asked.push(opts.presentationId);
      return undefined;
    },
  };
});

const deck = Presentation.parse({
  id: 'deck',
  title: 'Announcements',
  kind: 'slides',
  sections: [
    {
      id: 'sec',
      label: 'Main',
      short: 'M',
      slides: [
        { id: 'a', objects: [] },
        { id: 'b', objects: [] },
      ],
    },
  ],
});
const plan = {
  id: 'pl',
  rev: 1,
  name: 'Sunday',
  items: [{ id: 'it', kind: 'presentation', presentationId: deck.id }],
} as Plan;

describe('SlideGrid thumbnails and the deck font scope (B3)', () => {
  it('each slide thumbnail asks for its presentation', async () => {
    const { SlideGrid } = await import('../src/views/live/SlideGrid.tsx');
    const cues = expandCues({ plan, presentations: { deck }, media: {} });
    const op = { plan, live: false, cues, presentation: () => deck, media: () => undefined };
    asked.length = 0;
    renderToStaticMarkup(createElement(SlideGrid, { op, viewItem: 0 } as never));
    expect(asked).toEqual(['deck', 'deck']);
  });
});

describe('the plan editor preview thumbnails and the deck font scope (B3)', () => {
  it('each slide thumbnail asks for its presentation', async () => {
    const { SelectedItemSlidePreview } = await import('../src/views/plans/PlanEditor.tsx');
    asked.length = 0;
    renderToStaticMarkup(
      createElement(SelectedItemSlidePreview, {
        item: plan.items[0]!,
        planId: 'pl',
        planName: plan.name,
        presentation: deck,
        op: {
          presentation: () => deck,
          media: () => undefined,
          presentationsMap: { deck },
          mediaMap: {},
        },
        onChangeSections: () => undefined,
        onSkipSlides: () => undefined,
        onPromoteToSong: () => undefined,
      }),
    );
    expect(asked).toEqual(['deck', 'deck']);
  });
});
