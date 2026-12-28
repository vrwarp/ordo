import { describe, expect, it } from 'vitest';
import { initialState, reduce, reduceAll } from '@ordo/live-state';
import type { OutputHealthEntry } from '@ordo/protocol';
import { keyFace } from '@ordo/surfaces';
import { type Media, type Presentation, type SlideObject, parseLyrics, songFromParsed } from '@ordo/domain';
import { DoublePressGuard } from '../src/lib/confirm.ts';
import { allowedForRole, parseRoute, routeHash } from '../src/lib/route.ts';
import {
  armDot,
  cacheSummary,
  dotTitle,
  outputDot,
  outputIssues,
  rasterText,
  topBarNotes,
} from '../src/lib/health.ts';
import { deckView } from '../src/lib/deckView.ts';
import { FRAMES_OVER_NOTICE_ON } from '@ordo/domain/framesOverNotice.ts';
import type { LiveState } from '@ordo/domain';
import { applyLibraryDelta, type LibraryData } from '../src/lib/libraryData.ts';
import { swSource } from '../src/sw/template.ts';

function entry(p: Partial<OutputHealthEntry> = {}): OutputHealthEntry {
  return {
    outputId: 'o',
    connected: true,
    lastSeen: Date.now(),
    presented: 1,
    missed: 0,
    longTasks: 0,
    lateFlips: 0,
    cache: { ready: 1, total: 1 },
    gpuLost: 0,
    videoDropped: 0,
    ...p,
  };
}

describe('clear-all double press', () => {
  it('fires on the second press within 2 s only', () => {
    const g = new DoublePressGuard();
    expect(g.press(0)).toBe(false);
    expect(g.pendingUntil(500)).toBe(2000);
    expect(g.press(1500)).toBe(true);
    expect(g.pendingUntil(1600)).toBeUndefined();
    expect(g.press(5000)).toBe(false);
    expect(g.press(7500)).toBe(false);
    expect(g.press(8000)).toBe(true);
  });
});

describe('routes', () => {
  it('parses and formats hash routes', () => {
    expect(parseRoute('')).toEqual({ name: 'live' });
    expect(parseRoute('#/edit/abc')).toEqual({ name: 'edit', id: 'abc' });
    expect(parseRoute('#/settings/midi')).toEqual({ name: 'settings', page: 'midi' });
    expect(parseRoute('#/settings/bogus')).toEqual({ name: 'settings', page: 'outputs' });
    expect(parseRoute('#/library/media')).toEqual({ name: 'library', tab: 'media' });
    expect(parseRoute('#/nope')).toBeNull();
    expect(routeHash({ name: 'playlists', id: 'x y' })).toBe('#/playlists/x%20y');
    expect(allowedForRole({ name: 'live' }, 'edit')).toBe(false);
    expect(allowedForRole({ name: 'edit', id: 'a' }, 'edit')).toBe(true);
  });
});

describe('health dots', () => {
  it('derives output and arm colours', () => {
    expect(outputDot(undefined)).toBe('red');
    expect(outputDot(entry())).toBe('green');
    expect(outputDot(entry({ cache: { ready: 1, total: 3 } }))).toBe('amber');
    const s = { ...initialState(), armed: 2 };
    expect(armDot(entry({ armed: 2, armedOk: true }), 2, s)).toBe('green');
    expect(armDot(entry({ armed: 2, armedOk: false }), 2, s)).toBe('red');
    expect(armDot(entry({ armed: 1 }), 2, s)).toBe('amber');
    expect(armDot(entry({ connected: false }), 2, s)).toBe('grey');
    expect(cacheSummary([entry({ cache: { ready: 2, total: 4 } })], { ready: 3, total: 4 }).frac).toBe(0.5);
  });
});

describe('things to check on an output (design/27 §13, M7)', () => {
  const perf = {
    compositor: 'webgpu' as const,
    gpuMB: 90,
    uploadMs: 5.1,
    rasterMs: { n: 40, p50: 6, p95: 12, max: 20 },
    // a 1080 screen (Q105.d: above 1080 these alarms are notes)
    budgets: { rasterP95Ms: 10, uploadMs: 4, gpuMB: 100 },
  };

  it('none on a healthy output, and the dot stays green', () => {
    expect(outputIssues(entry({ ...perf, gpuMB: 300, alarms: undefined }))).toEqual([]);
    expect(outputDot(entry({ ...perf, gpuMB: 300 }))).toBe('green');
    expect(outputIssues(entry({ connected: false, fontFallbacks: ['calibri'] }))).toEqual([]);
  });

  it('says in plain words what an alarm means, with the figures in the detail', () => {
    const issues = outputIssues(
      entry({ ...perf, alarms: ['raster', 'upload', 'later'], wholeUploads: { count: 2, maxMs: 9.1 } }),
    );
    expect(issues.map((i) => [i.id, i.level])).toEqual([
      ['raster', 'warn'],
      ['upload', 'warn'],
    ]);
    for (const i of issues) {
      // No figures, units or jargon for the volunteer at the desk.
      expect(i.label).not.toMatch(/\d|ms\b|MB|p95|GPU|raster|texture/);
      expect(i.detail.length).toBeGreaterThan(20);
    }
    expect(issues[0]!.detail).toMatch(/p50 6 ms, p95 12 ms over the last 40 slides; target p95 ≤ 10 ms/);
    expect(issues[1]!.detail).toMatch(/up to 5.1 ms in one frame over the last minute; target ≤ 4 ms/);
    expect(issues[1]!.detail).toMatch(/2 frames uploaded the entire screen at once .* up to 9.1 ms/);
    // The label does not blame the graphics card for what the render worker's CPU time shows.
    expect(issues[1]!.label).toMatch(/^This computer/);
    expect(outputDot(entry({ ...perf, alarms: ['upload'] }))).toBe('amber');
    expect(dotTitle(entry({ ...perf, alarms: ['upload'] }), 'Audience 1')).toMatch(/slow to send new slides/);
    // GPU memory over its budget is no issue (ordo's own fixed allocation; design/27 §13).
    expect(outputIssues(entry({ ...perf, alarms: ['gpuMemory'] }))).toEqual([]);
    // Slides past the budget by their content are named in the detail, never in the label (M6 merge review).
    // The figures are those the alarm read: the slides whose content fits the budget (M6 merge re-review).
    const heavy = outputIssues(
      entry({
        ...perf,
        alarms: ['raster'],
        rasterHeavy: 7,
        rasterAlarmMs: { n: 33, p50: 5, p95: 11.5, max: 14 },
      }),
    );
    expect(heavy[0]!.detail).toMatch(
      /p50 5 ms, p95 11.5 ms over the last 33 slides whose content fits the budget \(7 more are past it by their content.*p95 12 ms with them\)/,
    );
    expect(heavy[0]!.label).toBe(issues[0]!.label);
  });

  it('reports missing fonts and characters no font has', () => {
    const issues = outputIssues(
      entry({
        fontFallbacks: ['calibri', 'aptos'],
        fontCoverage: { chars: '☧中', count: 3, scripts: ['Hani', 'Zyyy'] },
      }),
    );
    expect(issues.map((i) => [i.id, i.level])).toEqual([
      ['fontMissing', 'note'],
      ['fontCoverage', 'note'],
    ]);
    expect(issues[0]!.detail).toMatch(/Not loaded here: calibri, aptos/);
    expect(issues[1]!.detail).toMatch(
      /3 characters missing from this screen’s fonts: ☧ 中 … \(scripts: Hani, Zyyy\)/,
    );
    // Notes for the tech: the dot stays green (nothing to do during the service) and the tooltip lists them.
    expect(outputDot(entry({ fontFallbacks: ['calibri'] }))).toBe('green');
    expect(dotTitle(entry({ fontFallbacks: ['calibri'] }), 'Audience 1')).toMatch(/A font is missing/);
    // A red state stays red.
    expect(outputDot(entry({ fontFallbacks: ['calibri'], error: 'decode failed' }))).toBe('red');
  });

  it('says when parts of slides appeared late on a screen (W49), as a note; the units in the technical line', () => {
    const issues = outputIssues(entry({ unitsMade: 41, unitsLate: 2, unitCacheBytes: 96 * 1024 * 1024 }));
    expect(issues.map((i) => [i.id, i.level])).toEqual([['unitsLate', 'note']]);
    // design 29 §3, W49, word for word.
    expect(issues[0]!.label).toBe('Parts of 2 slides appeared a moment late on this screen.');
    expect(issues[0]!.detail).toMatch(
      /41 parts prepared ahead on this screen; 2 slides shown before all parts were ready, and the rest faded in/,
    );
    expect(issues[0]!.detail).toMatch(/Unit cache: 101 MB of 201 MB/);
    expect(outputIssues(entry({ unitsLate: 1 }))[0]!.label).toBe(
      'Parts of 1 slide appeared a moment late on this screen.',
    );
    // Nothing to do during a service: the dot stays green; the tooltip has the line and the units.
    expect(outputDot(entry({ unitsLate: 2 }))).toBe('green');
    const title = dotTitle(
      entry({ unitsMade: 41, unitsLate: 2, unitCacheBytes: 96 * 1024 * 1024 }),
      'Audience 1',
    );
    expect(title).toMatch(/units made 41, slides with late parts 2, unit cache 101 MB/);
    expect(title).toMatch(/Parts of 2 slides appeared a moment late/);
    // None late: no note, and the technical line only once units were made.
    expect(outputIssues(entry({ unitsMade: 41 }))).toEqual([]);
    expect(dotTitle(entry(), 'Audience 1')).not.toMatch(/units made/);
  });

  it.each([
    ['1920x1080', { rasterP95Ms: 10, uploadMs: 4, gpuMB: 100 }, 'warn', 'amber'],
    ['2560x1440', { rasterP95Ms: 15.2, uploadMs: 4, gpuMB: 178 }, 'note', 'green'],
    ['3840x2160', { rasterP95Ms: 30, uploadMs: 4, gpuMB: 400 }, 'note', 'green'],
  ] as const)(
    'alarms of a screen above 1080 are notes for Diagnostics, not top-bar alarms (Q105.d): %s',
    (_n, budgets, level, dot) => {
      const h = entry({ ...perf, budgets, alarms: ['raster', 'upload'] });
      const issues = outputIssues(h);
      expect(issues.map((i) => [i.id, i.level])).toEqual([
        ['raster', level],
        ['upload', level],
      ]);
      expect(outputDot(h)).toBe(dot);
      // the same plain words at every size; the tooltip always has them
      expect(dotTitle(h, 'Audience 1')).toMatch(/slow to prepare slides/);
      for (const i of issues) expect(/runs above 1080/.test(i.detail)).toBe(level === 'note');
    },
  );

  it('without budgets (an older output) the alarms stay alarms (Q105.d)', () => {
    expect(outputIssues(entry({ alarms: ['raster'] }))[0]!.level).toBe('warn');
  });

  it("the top bar lists a 1080 screen's alarm and not a 4K screen's (Q105.d)", () => {
    const notes = topBarNotes(
      [
        { id: 'a', name: 'Lobby' },
        { id: 'b', name: 'Audience 4K' },
      ],
      {
        a: entry({ ...perf, alarms: ['raster'] }),
        b: entry({ ...perf, budgets: { rasterP95Ms: 30, uploadMs: 4, gpuMB: 400 }, alarms: ['raster'] }),
      },
    );
    expect(notes).toContain(
      'Lobby: This computer is slow to prepare slides, so a slide may appear a moment late.',
    );
    expect(notes.some((n) => n.startsWith('Audience 4K:'))).toBe(false);
  });

  it('formats slide drawing times', () => {
    expect(rasterText(entry(perf))).toBe('6 / 12 ms');
    expect(rasterText(entry())).toBe('—');
  });
});

describe('deck view', () => {
  it('lists sections and highlights the live one', () => {
    const p = songFromParsed(parseLyrics('Verse 1\na\n\nChorus\nb'));
    let s = reduce(initialState(), {
      k: 'goLive',
      resolved: {
        playlist: {
          id: 'pl',
          rev: 1,
          name: 'x',
          items: [{ id: 'i', kind: 'presentation', presentationId: p.id }],
        },
        presentations: { [p.id]: p },
        media: {},
        fonts: [],
        looks: [],
        files: [],
        manifestId: 'm',
      },
    });
    s = reduce(s, { k: 'go', cueIndex: 1, at: 1 });
    const v = deckView(s, true);
    expect(v.sections.map((x) => x.short)).toEqual(['V1', 'C']);
    expect(v.liveSectionPos).toBe(1);
  });

  it('lists the items Next item goes to, past one whose slides are all hidden (design/27 §9)', () => {
    const deck = (id: string, hidden: boolean): Presentation => ({
      id,
      rev: 1,
      title: `Deck ${id}`,
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: `${id}s`, label: 'S', short: 'S', slides: [{ id: `${id}1`, objects: [], hidden }] }],
      arrangements: [],
      archived: false,
    });
    const decks = [deck('a', false), deck('b', true), deck('c', false), deck('d', false), deck('e', false)];
    let s = reduce(initialState(), {
      k: 'goLive',
      resolved: {
        playlist: {
          id: 'pl',
          rev: 1,
          name: 'x',
          items: decks.map((p, i) => ({ id: `i${i}`, kind: 'presentation' as const, presentationId: p.id })),
        },
        presentations: Object.fromEntries(decks.map((p) => [p.id, p])),
        media: {},
        fonts: [],
        looks: [],
        files: [],
        manifestId: 'm',
      },
    });
    s = reduce(s, { k: 'go', cueIndex: 0, at: 1 });
    const v = deckView(s, true);
    expect(v.nextItems).toEqual(['Deck c', 'Deck d', 'Deck e']);
    // "Next 1" presses Next item once and lands on the item it names.
    expect(s.cues[reduce(s, { k: 'nextItem', at: 2 }).live!]?.presentationId).toBe('c');
  });

  it("lights the play key for F8's target: a waiting click sound, then the slide video, then the audio", () => {
    const file = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
    const media = (id: string, kind: Media['kind']): Media => ({
      id,
      rev: 1,
      name: id,
      tags: [],
      kind,
      original: file,
      delivery: file,
      state: 'ready',
      loop: false,
      isBackground: false,
    });
    const clip = {
      id: 'v',
      type: 'image',
      box: { x: 100, y: 100, w: 800, h: 450, rotation: 0 },
      mediaId: 'clip',
      fit: 'contain',
      opacity: 1,
      radius: 0,
      play: { mediaId: 'clip' },
    } as SlideObject;
    const mix: Presentation = {
      id: 'mix',
      rev: 1,
      title: 'Mix',
      kind: 'slides',
      meta: { tags: [] },
      sections: [
        {
          id: 's',
          label: 'S',
          short: 'S',
          // b: an autoplay video and a sound that starts on click.
          slides: [
            { id: 'a', objects: [] },
            { id: 'b', objects: [clip], audio: { mediaId: 'sfx', start: 'click' } },
          ],
        },
      ],
      arrangements: [],
      archived: false,
    };
    const resolved = {
      playlist: {
        id: 'pl',
        rev: 1,
        name: 'x',
        items: [
          { id: 'i0', kind: 'media' as const, mediaId: 'bed', loop: true },
          { id: 'i1', kind: 'presentation' as const, presentationId: 'mix' },
        ],
      },
      presentations: { mix },
      media: { bed: media('bed', 'audio'), clip: media('clip', 'video'), sfx: media('sfx', 'audio') },
      fonts: [],
      looks: [],
      files: [],
      manifestId: 'm',
    };
    const play = { action: { id: 'mediaPlayPause' as const }, label: 'Play' };
    // Cue 0: the playlist audio plays; F8 pauses it.
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved },
      { k: 'go', cueIndex: 0, at: 100 },
    ]);
    let v = deckView(s, true);
    expect(v.mediaPlaying).toBe(true);
    expect(v.slideSoundWaiting).toBeUndefined();
    // Cue 2: the video plays and the click sound waits; F8 starts the sound, so the key offers Play.
    s = reduce(s, { k: 'go', cueIndex: 2, at: 200 });
    expect(s.layers.media.content?.state).toBe('playing');
    v = deckView(s, true);
    expect(v.mediaPlaying).toBe(false);
    expect(v.slideSoundWaiting).toBe(true);
    expect(keyFace(play, v)).toMatchObject({ label: 'Play', sub: 'sound' });
    // F8 started the sound: the next F8 pauses the video.
    s = reduce(s, { k: 'media.play', at: 500 });
    expect(s.audio.content).toMatchObject({ mediaId: 'sfx', state: 'playing' });
    v = deckView(s, true);
    expect(v.mediaPlaying).toBe(true);
    expect(v.slideSoundWaiting).toBeUndefined();
    expect(keyFace(play, v)).toMatchObject({ label: 'Pause' });
    expect(keyFace(play, v).sub).toBeUndefined();
    // The video paused while the sound plays on: F8 resumes the video, so the key offers Play.
    s = reduce(s, { k: 'media.play', at: 900 });
    expect(s.layers.media.content?.state).toBe('paused');
    expect(s.audio.content?.state).toBe('playing');
    expect(deckView(s, true).mediaPlaying).toBe(false);
  });
});

describe('library deltas', () => {
  it('upserts, deletes and updates settings keys', () => {
    const d = {
      seq: 1,
      presentations: [],
      playlists: [{ id: 'a', rev: 1, name: 'A', items: [] }],
      media: [],
      fonts: [],
      themes: [],
      folders: [],
      playlistFolders: [],
      settings: { general: { venueName: 'x' } } as unknown as LibraryData['settings'],
      jobs: {},
    } as LibraryData;
    const r = applyLibraryDelta(d, [
      { kind: 'playlist', id: 'a', deleted: true },
      { kind: 'playlist', id: 'b', entity: { id: 'b', rev: 1, name: 'B', items: [] } },
      { kind: 'settings', id: 'general', entity: { venueName: 'y' } },
      { kind: 'settings', id: 'weird' },
    ]);
    expect(r.data.playlists.map((p) => p.id)).toEqual(['b']);
    expect(r.data.settings.general.venueName).toBe('y');
    expect(r.refetchSettings).toBe(true);
    expect(d.playlists).toHaveLength(1);
  });
});

describe('service worker', () => {
  it('never caches /api or /ws', () => {
    const src = swSource(['index.html', 'assets/a.js'], 'v1');
    expect(src).toContain("url.pathname.includes('/api/')");
    expect(src).toContain('"assets/a.js"');
    expect(() => new Function(src)).not.toThrow();
  });
});

describe('RecoveringGate (review item 29)', () => {
  it('does not flash "Recovering" after a long main-thread task, but shows a real restart and a hung core', async () => {
    const { RecoveringGate } = await import('../src/lib/recovering.ts');
    const g = new RecoveringGate(500);
    let t = 0;
    expect(g.judge(t, false, 100)).toBe(false);
    t += 500;
    expect(g.judge(t, false, 200)).toBe(false);
    // A 2.5 s main-thread block: the first tick after it sees a 2.5 s old heartbeat (still queued).
    t += 2500;
    expect(g.judge(t, false, 2600)).toBe(false);
    t += 500;
    expect(g.judge(t, false, 100)).toBe(false);
    // A restart in progress always shows.
    t += 500;
    expect(g.judge(t, true, 100)).toBe(true);
    // A core that stops beating while this thread ticks on time shows after 750 ms.
    t += 500;
    expect(g.judge(t, false, 600)).toBe(false);
    t += 500;
    expect(g.judge(t, false, 1100)).toBe(true);
  });
});

describe('W46: a slide too slow to draw (d/svc item 7, FRAMES_OVER_NOTICE_ON)', () => {
  // The operator's own resolved state names the item and the slide (the output sends only the cue index).
  const cues = [
    { index: 0, itemIndex: 0, kind: 'slide' },
    { index: 1, itemIndex: 1, kind: 'slide' },
    { index: 2, itemIndex: 1, kind: 'slide' },
    { index: 3, itemIndex: 1, kind: 'slide' },
  ];
  const state = (live: number) =>
    ({
      live,
      cues,
      resolved: {
        playlist: {
          items: [
            { id: 'a', kind: 'presentation', presentationId: 'p0' },
            { id: 'b', kind: 'presentation', presentationId: 'p1' },
          ],
        },
        presentations: { p0: { title: 'Welcome' }, p1: { title: 'Easter' } },
      },
    }) as unknown as LiveState;

  it('is on in this build', () => {
    expect(FRAMES_OVER_NOTICE_ON).toBe(true);
  });

  it('names the item and the slide while that cue is live, as a warning the top bar shows', () => {
    const h = entry({ framesOver: 1, framesOverCue: 3 });
    const issues = outputIssues(h, state(3));
    const w46 = issues.find((i) => i.id === 'framesOver');
    expect(w46).toMatchObject({
      level: 'warn',
      label: 'Slide 3 of “Easter” was too slow to draw, so a simpler version of it is shown.',
    });
    expect(topBarNotes([{ id: 'o', name: 'Main screen' }], { o: h }, state(3))).toContain(
      'Main screen: Slide 3 of “Easter” was too slow to draw, so a simpler version of it is shown.',
    );
  });

  it('says nothing once that cue is no longer live, without a state, or with the switch off', () => {
    const h = entry({ framesOver: 1, framesOverCue: 3 });
    expect(outputIssues(h, state(2)).some((i) => i.id === 'framesOver')).toBe(false);
    expect(outputIssues(h).some((i) => i.id === 'framesOver')).toBe(false);
    expect(outputIssues(h, state(3), false).some((i) => i.id === 'framesOver')).toBe(false);
  });
});
