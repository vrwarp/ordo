import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LYRIC_STYLE,
  type GeneratedSpec,
  LOOK_LOWER_THIRD,
  LOOK_MAIN,
  LOOK_STAGE,
  LOOK_STREAM,
  type Look,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
  expandCues,
} from '@ordo/domain';
import { fadeMsFor, lookSignature, planFrame, planPreview, resolveLook, slideVisible } from './plan.ts';
import { liveState, resolved, slideLive } from './fixtures.test-util.ts';

describe('look visibility rules', () => {
  it('main look: background video, authored slide, crossfade', () => {
    const p = planFrame(slideLive(0), LOOK_MAIN);
    expect(p.background.key).toBe('bg|bgv|d1');
    expect(p.background.desc?.kind).toBe('video');
    expect(p.slide.key).toMatch(/^sl\|m1\|look-main\|0\|s1\|\|[0-9a-z]+$/);
    expect(p.slide.fadeMs).toBe(300);
    expect(p.slideCue).toBe(0);
    expect(p.clearColor).toEqual(LOOK_MAIN.clearColor);
  });

  it('lower-third look hides backgrounds and media, keeps song lyrics, and handles non-song slides', () => {
    const song = planFrame(slideLive(0), LOOK_LOWER_THIRD);
    expect(song.background.key).toBe('');
    expect(song.slide.key).not.toBe('');
    // With nonSong: 'text' (default), non-song slides show bottom-third text
    const talk = planFrame(slideLive(2), LOOK_LOWER_THIRD);
    expect(talk.slide.key).not.toBe('');
    expect(talk.slideCue).toBe(2);
    // With nonSong: 'none', non-song slides are dropped
    const dropLook: Look = {
      ...LOOK_LOWER_THIRD,
      layers: {
        ...LOOK_LOWER_THIRD.layers,
        slide:
          LOOK_LOWER_THIRD.layers.slide.mode === 'lyricOnly'
            ? { ...LOOK_LOWER_THIRD.layers.slide, nonSong: 'none' }
            : LOOK_LOWER_THIRD.layers.slide,
      },
    };
    const talkDropped = planFrame(slideLive(2), dropLook);
    expect(talkDropped.slide.key).toBe('');
  });

  it('lower-third look shows its holding slide instead of the background', () => {
    const look: Look = { ...LOOK_LOWER_THIRD, holdingMediaId: 'hold' };
    const p = planFrame(slideLive(0), look);
    expect(p.background.key).toBe('bg|hold|h1');
    expect(p.background.desc?.holding).toBe(true);
    const black = planFrame({ ...slideLive(0), black: true }, look);
    expect(black.background.key).toBe('');
  });

  it('a generated background carries its recipe, live and in the preview; a video of that name does not', () => {
    const spec = { v: 1 as const, field: 'haze', colors: ['#000000', '#111111', '#ffffff'] as const };
    const generated = {
      ...spec,
      colors: [...spec.colors],
      energy: 0,
      sun: 0,
      x: 0,
      seed: 1,
    } as GeneratedSpec;
    const show = (id: string) => {
      const s = slideLive(0);
      s.resolved = {
        ...s.resolved!,
        media: { ...s.resolved!.media, [id]: { ...s.resolved!.media[id]!, generated } },
      };
      s.layers.background = { content: { kind: 'background', mediaId: id }, at: 5, seq: 2 };
      return s;
    };
    const p = planFrame(show('bgi'), LOOK_MAIN).background;
    // The still's own key: a screen of an earlier version shows the same picture.
    expect(p.key).toBe('bg|bgi|i1');
    expect(p.desc?.generated).toEqual(generated);
    expect(planFrame(show('bgv'), LOOK_MAIN).background.desc).not.toHaveProperty('generated');
    const look: Look = { ...LOOK_LOWER_THIRD, holdingMediaId: 'bgi' };
    expect(planFrame(show('bgi'), look).background.desc).toMatchObject({ holding: true, generated });
    const s = show('bgi');
    const song = { ...s.resolved!.presentations.song!, backgroundMediaId: 'bgi' };
    const pv = planPreview(song, 's1', LOOK_MAIN, { media: (id) => s.resolved!.media[id] });
    expect(pv.background.desc?.generated).toEqual(generated);
  });

  it('stream look uses the key colour and never shows media', () => {
    const s = liveState();
    const withMedia = {
      ...s,
      layers: {
        ...s.layers,
        media: {
          content: {
            kind: 'media' as const,
            cueIndex: 4,
            mediaId: 'vid',
            mediaKind: 'video' as const,
            loop: false,
            onEnd: 'hold' as const,
            state: 'playing' as const,
            startedAt: 1000,
            positionMs: 0,
          },
          at: 1000,
          seq: 2,
        },
      },
    };
    const p = planFrame(withMedia, LOOK_STREAM);
    expect(p.clearColor).toEqual({ r: 0, g: 255, b: 0, a: 1 });
    expect(p.media.key).toBe('');
    // The content is kept for the audio master even though this look hides it.
    expect(p.media.desc?.key).toBe('md|4|vid|d2');
    expect(p.media.desc?.audio).toEqual({ pairId: undefined, gainDb: -3, loudnessLufs: -20 });
    const main = planFrame(withMedia, LOOK_MAIN);
    expect(main.media.key).toBe('md|4|vid|d2');
  });

  it('stage look cuts and includes the next slide in the key', () => {
    const p = planFrame(slideLive(0), LOOK_STAGE);
    expect(p.slide.fadeMs).toBe(0);
    expect(p.slide.desc?.nextSlide?.id).toBe('s2');
    expect(p.slide.key).toMatch(/\|s2\|[0-9a-z]+\.[0-9a-z]+$/);
  });

  it('authored look draws nothing for an empty slide', () => {
    const p = planFrame(slideLive(3), LOOK_MAIN);
    expect(p.slide.key).toBe('');
    expect(p.slideCue).toBe(3);
  });

  it('lower thirds follow the look rule', () => {
    const s = { ...slideLive(0) };
    s.layers = {
      ...s.layers,
      lowerThird: { content: { kind: 'lowerThird', text: 'Pastor Sam' }, at: 5, seq: 3 },
    };
    expect(planFrame(s, LOOK_MAIN).lowerThird.key).toContain('Pastor Sam');
    expect(planFrame(s, LOOK_STAGE).lowerThird.key).toBe('');
  });

  it('the lobby and stream banner is planned over the words that are up, and moves with them', () => {
    const banner = { content: { kind: 'lowerThird' as const, text: 'Pastor Sam' }, at: 500, seq: 3 };
    const shown = (s: ReturnType<typeof slideLive>) => ({
      ...s,
      layers: { ...s.layers, lowerThird: banner },
    });
    for (const look of [LOOK_LOWER_THIRD, LOOK_STREAM]) {
      const one = planFrame(shown(slideLive(0, 1000)), look).lowerThird;
      const two = planFrame(shown(slideLive(1, 2000)), look).lowerThird;
      expect(one.desc?.words?.slide.id).toBe('s1');
      expect(two.desc?.words?.slide.id).toBe('s2');
      expect(one.key).not.toBe(two.key);
      // With the slide's change, not at the moment the banner was shown.
      expect([one.at, two.at]).toEqual([1000, 2000]);
      // No words: cleared, and a slide with none.
      const cleared = slideLive(0);
      cleared.layers = { ...cleared.layers, slide: { content: null, at: 3000, seq: 4 } };
      const usual = planFrame(shown(cleared), look).lowerThird;
      expect(usual.desc).not.toHaveProperty('words');
      expect(usual.at).toBe(3000);
      expect(planFrame(shown(slideLive(3)), look).lowerThird.key).toBe(usual.key);
      // Shown while words are up: at its own time.
      const later = shown(slideLive(0, 100));
      expect(planFrame(later, look).lowerThird.at).toBe(500);
    }
    const main = planFrame(shown(slideLive(0, 1000)), LOOK_MAIN).lowerThird;
    expect(main.desc).not.toHaveProperty('words');
    expect(main.at).toBe(500);
    expect(main.key).toBe(planFrame(shown(slideLive(1, 2000)), LOOK_MAIN).lowerThird.key);
  });

  it('idle draws only the clear colour', () => {
    const p = planFrame({ ...slideLive(0), mode: 'idle' }, LOOK_MAIN);
    expect(p.idle).toBe(true);
    expect([p.background.key, p.slide.key, p.lowerThird.key, p.media.key]).toEqual(['', '', '', '']);
  });

  it('keys change with the look signature', () => {
    const a = planFrame(slideLive(0), LOOK_MAIN, { lookSig: lookSignature(LOOK_MAIN, 1920, 1080) });
    const edited = { ...LOOK_MAIN, clearColor: { r: 1, g: 2, b: 3, a: 1 } };
    const b = planFrame(slideLive(0), edited, { lookSig: lookSignature(edited, 1920, 1080) });
    expect(a.slide.key).not.toBe(b.slide.key);
  });
});

describe('a live text fix (slide.editText) is drawn by a screen that already drew the slide', () => {
  /** `s` with the text of the slide of cue `i` replaced, as the reducer's fix leaves it (a new slide object). */
  const fixed = (s: ReturnType<typeof slideLive>, i: number, text: string) => {
    const c = s.cues[i]!;
    const r = s.resolved!;
    const p = r.presentations[c.presentationId!]!;
    const sections = p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((sl) =>
        sl.id !== c.slideId
          ? sl
          : { ...sl, objects: sl.objects.map((o) => (o.type === 'text' ? { ...o, text } : o)) },
      ),
    }));
    return { ...s, resolved: { ...r, presentations: { ...r.presentations, [p.id]: { ...p, sections } } } };
  };

  it('the slide key changes with the words of the slide, so its prepared picture is not reused', () => {
    const before = slideLive(0);
    const after = fixed(before, 0, 'Amazing Grace, how sweet');
    expect(planFrame(after, LOOK_MAIN).slide.desc?.slide).not.toEqual(
      planFrame(before, LOOK_MAIN).slide.desc?.slide,
    );
    expect(planFrame(after, LOOK_MAIN).slide.key).not.toBe(planFrame(before, LOOK_MAIN).slide.key);
    // the same words again are the same key: a screen that reloads keeps what it prepared
    expect(planFrame(fixed(before, 0, 'Amazing Grace, how sweet'), LOOK_MAIN).slide.key).toBe(
      planFrame(after, LOOK_MAIN).slide.key,
    );
  });

  it('a look that draws the next slide follows a fix of the next slide; one that does not keeps its key', () => {
    const before = slideLive(0);
    const after = fixed(before, 1, 'fixed next words');
    expect(planFrame(before, LOOK_STAGE).slide.desc?.nextSlide).toBeDefined();
    expect(planFrame(after, LOOK_STAGE).slide.key).not.toBe(planFrame(before, LOOK_STAGE).slide.key);
    expect(planFrame(after, LOOK_MAIN).slide.key).toBe(planFrame(before, LOOK_MAIN).slide.key);
  });
});

describe('a stage look (PR #28)', () => {
  const withProps = (look: Look, props: Partial<Look['layers']['props']>): Look => ({
    ...look,
    layers: { ...look.layers, props: { ...look.layers.props, ...props } },
  });
  const picture: Slide = {
    id: 'pic',
    objects: [
      {
        id: 'img',
        type: 'image',
        box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
        mediaId: 'm1',
        fit: 'cover',
        opacity: 1,
        radius: 0,
      },
    ],
    notes: 'Read Psalm 23 slowly. Pause after verse 4.',
  };
  const empty: Slide = { id: 'empty', objects: [], notes: 'Welcome everyone; announce the potluck.' };

  it('draws the notes of a slide with no text of its own (the stage preview), only while its notes are on', () => {
    expect(slideVisible(LOOK_STAGE, picture, 'slides')).toBe(true);
    expect(slideVisible(LOOK_STAGE, empty, 'slides')).toBe(true);
    expect(slideVisible(LOOK_STAGE, empty, 'song')).toBe(true);
    expect(slideVisible(withProps(LOOK_STAGE, { notes: false }), empty, 'slides')).toBe(false);
    expect(slideVisible(LOOK_STAGE, { ...empty, notes: '  ' }, 'slides')).toBe(false);
    // A look that is not a stage look shows notes only when they are turned on.
    expect(slideVisible(LOOK_LOWER_THIRD, empty, 'slides')).toBe(false);
    expect(slideVisible(withProps(LOOK_LOWER_THIRD, { notes: true }), empty, 'slides')).toBe(true);
  });

  it("an output's planned slide carries no notes: its slide raster never draws them", () => {
    const s = slideLive(0);
    const r = structuredClone(s.resolved) as ResolvedPlaylist;
    const c = s.cues[0]!;
    const slide = r.presentations[c.presentationId!]!.sections.flatMap((x) => x.slides).find(
      (x) => x.id === c.slideId,
    )!;
    slide.notes = 'Band: key change after verse 2';
    const p = planFrame({ ...s, resolved: r }, LOOK_STAGE);
    expect(p.slide.desc?.slide.id).toBe(c.slideId);
    expect(p.slide.desc?.slide.notes).toBeUndefined();
  });
});

describe('transitions', () => {
  it('cut looks always cut; otherwise the presentation override wins', () => {
    expect(fadeMsFor(LOOK_STAGE, { kind: 'crossfade', ms: 500 })).toBe(0);
    expect(fadeMsFor(LOOK_MAIN, { kind: 'crossfade', ms: 800 })).toBe(800);
    expect(fadeMsFor(LOOK_MAIN, { kind: 'cut' })).toBe(0);
    expect(fadeMsFor(LOOK_MAIN)).toBe(300);
  });
});

describe('resolveLook', () => {
  it('prefers config looks, then playlist looks, then the fallback', () => {
    const custom = { ...LOOK_MAIN, name: 'Custom main' };
    expect(resolveLook('look-main', [[custom], [LOOK_MAIN]], LOOK_STAGE).name).toBe('Custom main');
    expect(resolveLook('look-stage', [[custom], [LOOK_STAGE]], LOOK_MAIN).id).toBe('look-stage');
    expect(resolveLook('nope', [[custom]], LOOK_STAGE).id).toBe('look-stage');
  });
});

describe('send to preview (prd/03)', () => {
  const song = resolved.presentations.song!;
  const mediaLookup = (id: string) => resolved.media[id];

  it('shows the named slide under the look at once, with the background when the look shows it', () => {
    const p = planPreview(song, 's2', LOOK_MAIN, { media: mediaLookup });
    expect(p.idle).toBe(false);
    expect(p.slide.desc?.slideId).toBe('s2');
    expect(p.slide.key).toMatch(/^pv\|song\|1\|look-main\|s2\|$/);
    expect(p.slide.at).toBe(0);
    expect(p.slide.fadeMs).toBe(300);
    expect(p.slideCue).toBe(-1);
    expect(p.background.key).toBe('bg|bgv|d1');
    expect(p.media.key).toBe('');
    // A slide-level background wins over the presentation's.
    const withSlideBg = {
      ...song,
      sections: [
        { ...song.sections[0]!, slides: [{ ...song.sections[0]!.slides[0]!, backgroundMediaId: 'bgi' }] },
      ],
    };
    expect(planPreview(withSlideBg, 's1', LOOK_MAIN, { media: mediaLookup }).background.key).toBe(
      'bg|bgi|i1',
    );
  });

  it('defaults to the first slide and carries the next slide on stage looks', () => {
    const p = planPreview(song, undefined, LOOK_STAGE, { media: mediaLookup });
    expect(p.slide.desc?.slideId).toBe('s1');
    expect(p.slide.desc?.nextSlide?.id).toBe('s2');
    expect(p.slide.fadeMs).toBe(0);
    // Stage hides backgrounds and has no holding slide.
    expect(p.background.key).toBe('');
  });

  it('uses the holding slide where the look hides backgrounds, and is idle for an unknown slide', () => {
    const lobby: Look = { ...LOOK_LOWER_THIRD, holdingMediaId: 'hold' };
    const p = planPreview(song, 's1', lobby, { media: mediaLookup });
    expect(p.background.key).toBe('bg|hold|h1');
    expect(p.background.desc?.holding).toBe(true);
    expect(planPreview(song, 'nope', LOOK_MAIN).idle).toBe(true);
    // Without a media lookup the slide still renders, just without its background.
    expect(planPreview(song, 's1', LOOK_MAIN).background.key).toBe('');
  });
});

describe('the next slide skips hidden slides (design/27 §9)', () => {
  const slide = (id: string, hidden?: true): Slide => ({
    id,
    objects: [
      {
        id: `${id}-t`,
        type: 'text',
        box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
        text: id.toUpperCase(),
        style: DEFAULT_LYRIC_STYLE,
        opacity: 1,
      },
    ],
    ...(hidden ? { hidden } : {}),
  });
  const deck: Presentation = {
    id: 'deck',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 'm', label: 'Main', short: 'M', slides: [slide('a'), slide('h', true), slide('b')] }],
    arrangements: [],
    archived: false,
  };
  const r: ResolvedPlaylist = {
    ...resolved,
    playlist: { ...resolved.playlist, items: [{ id: 'i', kind: 'presentation', presentationId: 'deck' }] },
    presentations: { deck },
  };
  const showing = (i: number) => {
    const cues = expandCues(r);
    const s = liveState({ resolved: r, cues, live: i });
    return {
      ...s,
      layers: {
        ...s.layers,
        slide: {
          content: {
            kind: 'slide' as const,
            cueIndex: i,
            presentationId: 'deck',
            slideId: cues[i]!.slideId!,
          },
          at: 1000,
          seq: 1,
        },
      },
    };
  };

  it('the lyric-only next band shows the slide Next goes to', () => {
    expect(planFrame(showing(0), LOOK_STAGE).slide.desc?.nextSlide?.id).toBe('b');
    // A hidden slide a click showed is followed by the next shown one.
    expect(planFrame(showing(1), LOOK_STAGE).slide.desc?.nextSlide?.id).toBe('b');
    expect(planFrame(showing(2), LOOK_STAGE).slide.desc?.nextSlide).toBeUndefined();
  });

  it('so does the preview of a presentation', () => {
    expect(planPreview(deck, 'a', LOOK_STAGE).slide.desc?.nextSlide?.id).toBe('b');
    expect(planPreview(deck, 'h', LOOK_STAGE).slide.desc?.nextSlide?.id).toBe('b');
  });
});

describe('a Background override over slides imported on a colour (Cue.backgroundOverride)', () => {
  /** A ProPresenter song on its presentation's colour: each slide's bottom object is that colour. */
  const onColour: Presentation = {
    id: 'pro',
    rev: 1,
    title: 'Holy',
    kind: 'song',
    meta: { tags: [] },
    sections: [
      {
        id: 'v',
        label: 'Verse',
        short: 'V',
        slides: [
          {
            id: 'v1',
            objects: [
              {
                id: 'bd',
                type: 'shape',
                box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
                shape: 'rect',
                fill: { r: 20, g: 40, b: 120, a: 1 },
                opacity: 1,
                radius: 0,
                origin: { src: 'pro7', role: 'bg' },
              },
              {
                id: 'lyric',
                type: 'text',
                box: { x: 100, y: 400, w: 1720, h: 300, rotation: 0 },
                text: 'Holy, holy, holy',
                style: DEFAULT_LYRIC_STYLE,
                opacity: 1,
              },
            ],
          },
        ],
      },
    ],
    arrangements: [],
    archived: false,
  };
  const live = (override: boolean) => {
    const r: ResolvedPlaylist = {
      ...resolved,
      playlist: {
        ...resolved.playlist,
        items: [
          {
            id: 'i1',
            kind: 'presentation',
            presentationId: 'pro',
            ...(override ? { backgroundMediaId: 'bgv' } : {}),
          },
        ],
      },
      presentations: { pro: onColour },
    };
    const cues = expandCues(r);
    const base = liveState({ resolved: r, cues });
    return {
      ...base,
      live: 0,
      layers: {
        ...base.layers,
        slide: {
          content: { kind: 'slide' as const, cueIndex: 0, presentationId: 'pro', slideId: 'v1' },
          at: 1,
          seq: 1,
        },
        background: override
          ? { content: { kind: 'background' as const, mediaId: 'bgv' }, at: 1, seq: 1 }
          : base.layers.background,
      },
    };
  };
  const ids = (s: Slide | undefined) => s?.objects.map((o) => o.id);

  it('draws the slide without its backdrop over the override, as imported otherwise', () => {
    const over = planFrame(live(true), LOOK_MAIN);
    expect(over.background.desc?.mediaId).toBe('bgv');
    expect(ids(over.slide.desc?.slide)).toEqual(['lyric']);
    expect(ids(planFrame(live(false), LOOK_MAIN).slide.desc?.slide)).toEqual(['bd', 'lyric']);
    // A look that hides backgrounds keeps the slide as imported (its colour, not the look's clear colour).
    const hidden: Look = {
      ...LOOK_MAIN,
      layers: { ...LOOK_MAIN.layers, background: { ...LOOK_MAIN.layers.background, visible: false } },
    };
    expect(ids(planFrame(live(true), hidden).slide.desc?.slide)).toEqual(['bd', 'lyric']);
  });
});

describe('a Bible passage over what is live (design/49)', () => {
  const words = (id: string, text: string): Slide => ({
    id,
    objects: [
      {
        id: `${id}-o`,
        type: 'text',
        box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
        text,
        style: DEFAULT_LYRIC_STYLE,
        opacity: 1,
      },
    ],
  });
  const over = (s: ReturnType<typeof slideLive>, index = 0) => ({
    ...s,
    passage: {
      id: 'p',
      title: 'Romans 8:28–39',
      slides: [words('p0', 'We know'), words('p1', 'What then')],
      index,
      at: 77,
      seq: s.seq,
    },
  });

  it('is drawn in the place of the slide, over the same background, and the slide is then as it was', () => {
    const s = slideLive(0);
    const plain = planFrame(s, LOOK_MAIN);
    const p = planFrame(over(s), LOOK_MAIN);
    expect(p.slide.desc?.slide.id).toBe('p0');
    expect(p.slide.at).toBe(77);
    expect(p.background).toEqual(plain.background);
    // Health goes on telling of the cue that is live.
    expect(p.slideCue).toBe(plain.slideCue);
    expect(planFrame(over(s, 1), LOOK_MAIN).slide.key).not.toBe(p.slide.key);
  });

  it('shows the words alone where a look does, with its next part on the stage', () => {
    const s = slideLive(0);
    expect(planFrame(over(s), LOOK_LOWER_THIRD).slide.desc?.slide.id).toBe('p0');
    expect(planFrame(over(s), LOOK_STAGE).slide.desc?.nextSlide?.id).toBe('p1');
    expect(planFrame(over(s, 1), LOOK_STAGE).slide.desc?.nextSlide).toBeUndefined();
  });

  it('is not for the audience in a rehearsal', () => {
    const s = { ...over(slideLive(0)), rehearsal: {} };
    expect(planFrame(s, LOOK_MAIN).slide.desc).toBeNull();
    expect(planFrame(s, LOOK_STAGE).slide.desc?.slide.id).toBe('p0');
  });
});
