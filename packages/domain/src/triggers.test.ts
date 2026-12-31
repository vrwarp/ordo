import { describe, expect, it } from 'vitest';
import * as schemas from './schemas.ts';
import { MidiPreset, Playlist, PlaylistItem, type ServicePart, Slide } from './schemas.ts';
import { validatePlaylist } from './goLive.ts';
import { planReadiness } from './playlistOps.ts';
import { DEFAULT_SERVICE_PARTS, lightSteps, partActions, SERVICE_PART_KINDS, withParts } from './triggers.ts';

const part = (kind: ServicePart['kind'], over: Partial<ServicePart> = {}): ServicePart => ({
  id: kind,
  name: kind,
  kind,
  ...over,
});
const all = { presetId: 'p', stageLookId: 'l', minutes: 20, musicId: 'm' };
const doing = (kind: ServicePart['kind'], own: object = {}, more: object = {}, items: object[] = []) =>
  partActions(
    Playlist.parse({
      id: 'x',
      name: 'X',
      items: [{ id: 'h', kind: 'header', title: 'H', part: { typeId: kind, ...own } }, ...items],
      ...more,
    }),
    0,
    [part(kind, all)],
  );

describe('what a section does', () => {
  it('is what its kind does by itself, and what the church set of it', () => {
    expect(doing('worship').map((a) => a.do)).toEqual([
      'clear',
      'stageLook',
      'stageTimer',
      'music',
      'lights',
    ]);
    expect(doing('worship')).toContainEqual({ do: 'music' });
    expect(doing('worship')).toContainEqual({ do: 'stageTimer', lengthMs: 1_200_000, warn: true });
    expect(doing('sermon')[0]).toEqual({ do: 'clear', what: 'background' });
    expect(doing('after')).toContainEqual({ do: 'music', play: 'm' });
    expect(doing('before', {}, { serviceTime: '10:00' })).toContainEqual({
      do: 'countdown',
      timer: { kind: 'countdownTo', timeOfDay: '10:00' },
    });
  });
  it('leaves out what a kind has not', () => {
    // No minutes for announcements, no music for a sermon, no countdown without a time.
    expect(doing('announcements').some((a) => a.do === 'stageTimer')).toBe(false);
    expect(doing('sermon').some((a) => a.do === 'music')).toBe(false);
    expect(doing('before').some((a) => a.do === 'countdown')).toBe(false);
  });
  it('is nothing for a section that is gone', () => {
    const p = Playlist.parse({
      id: 'x',
      name: 'X',
      items: [{ id: 'h', kind: 'header', title: 'H', part: { typeId: 'gone' } }],
    });
    expect(partActions(p, 0, [part('worship', all)])).toEqual([]);
    expect(withParts(p, [part('worship', all)]).items[0]).not.toHaveProperty('actions');
  });
  it('asks only the loops under its own heading', () => {
    const loop = {
      id: 'l',
      kind: 'loop',
      defaultSlideMs: 1,
      musicId: 'own',
      entries: [{ id: 'e', kind: 'media', mediaId: 'v' }],
    };
    const next = { id: 'h2', kind: 'header', title: 'N' };
    const plays = (items: object[]) => doing('before', {}, {}, items).some((a) => a.do === 'music');
    expect(plays([loop])).toBe(false);
    expect(plays([{ ...loop, skipped: true }])).toBe(true);
    expect(plays([{ ...loop, entries: [] }])).toBe(true);
    expect(plays([next, loop])).toBe(true);
  });
  it('is put in the copy a service runs from, over what a stored one says', () => {
    const p = Playlist.parse({
      id: 'x',
      name: 'X',
      items: [{ id: 'h', kind: 'header', title: 'H', actions: [{ do: 'music' }] }],
    });
    expect(withParts(p, undefined).items[0]).not.toHaveProperty('actions');
    for (const raw of [undefined, null, 3, { items: 'x' }, { items: [null, 4, {}] }])
      expect(withParts(raw, undefined)).toEqual(raw);
  });
  it('a church that changed nothing has one of each kind but Other', () => {
    expect(DEFAULT_SERVICE_PARTS.map((p) => p.kind)).toEqual(
      Object.keys(SERVICE_PART_KINDS).filter((k) => k !== 'other'),
    );
  });
});

describe('a deck says nothing of the room', () => {
  it('has no field for lights, music or a stage layout, in any of its schemas', () => {
    const room = /midi|onShow|presetId|stageLook|musicId|trigger/i;
    for (const name of ['Presentation', 'Slide', 'Section', 'Media'] as const)
      expect(Object.keys(schemas[name].shape).filter((k) => room.test(k))).toEqual([]);
    const cue = { id: 'c', channel: 1, type: 'noteOn', number: 1, value: 1 };
    const old = { id: 's', objects: [], midi: { kind: 'cues', cues: [cue] }, midiCues: [cue], onShow: {} };
    expect(Slide.parse(old)).toEqual({ id: 's', objects: [] });
  });
});

describe('a playlist from before', () => {
  const song = { id: 'a', kind: 'presentation', presentationId: 'P' };
  const raw = {
    id: 'x',
    name: 'X',
    items: [
      { ...song, midi: { kind: 'preset', presetId: 'p' }, onShow: { music: { fade: true } } },
      { id: 'b', kind: 'action', action: 'clearAll' },
      { ...song, id: 'c', stageTimer: { lengthMs: 60_000, startSlideId: 's' } },
    ],
  };
  it('opens, saves and goes live, without what was dropped', () => {
    const items = [song, { ...song, id: 'c', stageTimer: { lengthMs: 60_000 } }];
    expect(Playlist.parse(raw).items).toEqual(items);
    expect(validatePlaylist(raw)).toMatchObject({ playlist: { items }, problems: [] });
  });
  it('one row that does not read does not take the others along', () => {
    const bad = { id: 't', kind: 'trigger', title: 'T', actions: [{ do: 'explode' }] };
    const { playlist, problems } = validatePlaylist({ ...raw, items: [...raw.items, bad] });
    expect(playlist.items).toHaveLength(2);
    expect(problems).toHaveLength(1);
    // The trigger of an item is dropped, and the item stays.
    expect(PlaylistItem.parse({ ...song, trigger: [{ do: 'screen', what: 'black' }] })).toEqual(song);
  });
});

it('counts scenes on and back', () => {
  const presets = (['next', 'prev', undefined] as const).map((step) =>
    MidiPreset.parse({ id: step ?? 'look', name: 'n', cues: [{ id: 'c' }], ...(step ? { step } : {}) }),
  );
  const lights = (...ids: string[]) => ids.map((presetId) => ({ do: 'lights' as const, presetId }));
  expect(lightSteps(lights('next', 'next', 'look', 'prev', 'gone'), presets)).toBe(1);
  expect(lightSteps([{ do: 'music' }], undefined)).toBe(0);
});

it('Ready? says what a section lacks', () => {
  const playlist = {
    items: [
      { id: 'h', kind: 'header' as const, title: 'H', part: { typeId: 'before' } },
      {
        id: 't',
        kind: 'trigger' as const,
        title: 'T',
        actions: [{ do: 'lights' as const, presetId: 'gone' }],
      },
    ],
  };
  const from = {
    presentation: () => undefined,
    media: () => undefined,
    parts: [part('before', { stageLookId: 'gone' })],
    presets: [],
    looks: [],
  };
  expect(planReadiness(playlist, from).map((f) => [f.itemId, f.what])).toEqual([
    ['h', 'stage_look_gone'],
    ['h', 'no_service_time'],
    ['t', 'preset_gone'],
  ]);
  expect(
    planReadiness(
      { ...playlist, serviceTime: '10:00' },
      { ...from, looks: [{ id: 'gone' }], presets: [{ id: 'gone' }] },
    ),
  ).toEqual([]);
});
