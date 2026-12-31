/** Sections and triggers in words, and moved between a row and an item (design/47 §3). */
import {
  DEFAULT_SERVICE_PARTS,
  type HeaderItem,
  type LiveState,
  type Playlist,
  type PlaylistItem,
  type ServicePart,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { computePlaylistReadiness } from './playlists.ts';
import {
  actionWords,
  itemOntoRow,
  kindWords,
  scenesJumpedOver,
  lightsWords,
  newSection,
  partOf,
  partWords,
  playlistSendsLights,
  ranWords,
  rowOntoItem,
  withSection,
} from './triggers.ts';

const names = {
  presets: [{ id: 'low', name: 'Low' }],
  looks: [{ id: 'talk', name: 'Talk', kind: 'stage' as const }],
  music: [{ id: 'm', name: 'Before' }],
};
const PARTS: ServicePart[] = DEFAULT_SERVICE_PARTS.map((p) =>
  p.kind === 'worship' ? { ...p, presetId: 'low', stageLookId: 'talk', minutes: 20 } : { ...p },
);
const deck = (id: string, more = {}): PlaylistItem =>
  ({ id, kind: 'presentation', presentationId: `d-${id}`, ...more }) as PlaylistItem;
const row = (id: string, actions: object[]): PlaylistItem =>
  ({ id, kind: 'trigger', title: '', actions }) as PlaylistItem;
const heading = (id: string, typeId?: string, more = {}): HeaderItem => ({
  id,
  kind: 'header',
  title: id,
  ...(typeId ? { part: { typeId, ...more } } : {}),
});
const plan = (items: PlaylistItem[], more = {}): Playlist =>
  ({ id: 'p', rev: 1, name: 'Sunday', items, ...more }) as Playlist;

describe('sections in words', () => {
  const says = (p: Playlist, i = 0) =>
    partWords(partOf(p, i, PARTS)?.actions ?? [], names).map((w) => w.text);

  it('a heading says what is set of it, and not what its kind does every time', () => {
    expect(says(plan([heading('a', 'part-worship'), deck('x')]))).toEqual([
      'Lights: Low',
      'Stage: Talk',
      '20 min',
    ]);
    expect(says(plan([heading('a', 'part-sermon'), deck('x')]))).toEqual([]);
    expect(says(plan([heading('a'), deck('x')]))).toEqual([]);
    expect(
      says(plan([heading('a', 'part-worship', { minutes: null, presetId: 'gone' }), deck('x')])),
    ).toEqual(['Deleted lighting preset', 'Stage: Talk']);
    expect(says(plan([heading('a', 'part-before'), deck('x')], { serviceTime: '09:30' }))).toEqual([
      'Countdown to 09:30',
    ]);
    expect(kindWords('worship')).toBe('By itself it fades out the music and dismisses the stage messages.');
    expect(kindWords('other')).toBe('');
  });

  it('every action has its words, and says when what it names is gone', () => {
    const say = (a: object) => actionWords(a as never, names);
    expect(say({ do: 'music' })).toEqual({ text: 'Fades out the music' });
    expect(say({ do: 'music', play: 'x' })).toEqual({ text: 'Deleted music playlist', gone: true });
    expect(say({ do: 'stageLook', lookId: 'x' }).gone).toBe(true);
    expect(say({ do: 'stageTimer', lengthMs: 90_000 }).text).toBe('Stage timer: 1:30 min');
    expect(say({ do: 'screen', what: 'black' }).text).toBe('Goes to black');
  });

  it('another section takes over the heading’s name, unless somebody gave it one', () => {
    const [, worship, , sermon] = PARTS;
    const h = newSection(worship!);
    expect(withSection(h, sermon, PARTS)).toMatchObject({ title: 'Sermon', part: { typeId: 'part-sermon' } });
    expect(withSection({ ...h, title: 'Evening praise' }, sermon, PARTS).title).toBe('Evening praise');
    expect(withSection(h, undefined, PARTS)).toEqual({ id: h.id, kind: 'header', title: 'Worship' });
  });

  it('the lights and what is live', () => {
    expect([0, 1, 3, -1, -2].map(lightsWords)).toEqual([
      '',
      '1 light change not sent',
      '3 light changes not sent',
      'Lights are 1 light change ahead',
      'Lights are 2 light changes ahead',
    ]);
    const s = { ran: { by: { a: { at: Date.UTC(2026, 0, 4, 9, 31) } } } } as unknown as LiveState;
    expect(ranWords(s, 'a', { timeZone: 'UTC', clock24h: true })).toBe('Ran 09:31');
    expect(ranWords(s, 'b', { timeZone: 'UTC', clock24h: true })).toBe('');
  });
});

describe('a trigger row and an item', () => {
  const lights = { do: 'lights', presetId: 'low' };

  it('goes onto the item after it, before what that has, and back', () => {
    const items = [row('t', [lights]), deck('x', { trigger: [{ do: 'music' }] })];
    const onto = rowOntoItem(items, 't')!;
    expect(onto).toEqual([deck('x', { trigger: [lights, { do: 'music' }] })]);
    const back = itemOntoRow(onto, 'x', 'Lights');
    expect(back).toMatchObject([
      { kind: 'trigger', title: 'Lights', actions: [lights, { do: 'music' }] },
      deck('x'),
    ]);
    expect(back[1]).not.toHaveProperty('trigger');
  });

  it('not when there is no item after it, or it does what only a row can', () => {
    expect(rowOntoItem([row('t', [lights])], 't')).toBeUndefined();
    expect(rowOntoItem([row('t', [lights]), heading('h'), deck('x')], 't')).toBeUndefined();
    expect(rowOntoItem([row('t', [lights]), row('u', []), deck('x')], 't')).toBeUndefined();
    expect(rowOntoItem([row('t', [{ do: 'clear', what: 'words' }]), deck('x')], 't')).toBeUndefined();
    const full = deck('x', { trigger: Array(8).fill(lights) });
    expect(rowOntoItem([row('t', [lights]), full], 't')).toBeUndefined();
  });
});

describe('before a service', () => {
  const timer = { id: 'x', kind: 'timer', timer: { kind: 'elapsed' } } as unknown as PlaylistItem;
  const said = (items: PlaylistItem[], more = {}, parts = PARTS) =>
    computePlaylistReadiness(plan(items, more), [], [], {}, undefined, [], { parts, names }).map(
      (i) => i.text,
    );

  it('says what a section or trigger cannot do', () => {
    expect(said([heading('Worship', 'part-worship'), timer])).toEqual([]);
    expect(said([heading('Worship', 'part-worship', { presetId: 'no', stageLookId: 'no' }), timer])).toEqual([
      'Worship: the lighting preset is gone',
      'Worship: the stage layout is gone',
    ]);
    expect(said([heading('Old', 'no-such'), timer])).toEqual([
      'Old: its section is not in Settings any more',
    ]);
    expect(said([row('t', [{ do: 'lights', presetId: 'no' }]), timer])).toEqual([
      'An item: the lighting preset is gone',
    ]);
  });

  it('a pre-service without a time has no countdown, unless its loop has one', () => {
    const none = ['Pre: no countdown, the playlist has no service time'];
    expect(said([heading('Pre', 'part-before'), timer])).toEqual(none);
    expect(said([heading('Pre', 'part-before'), timer], { serviceTime: '09:30' })).toEqual([]);
  });

  it('knows whether a playlist sends lights at all', () => {
    const sends = (items: PlaylistItem[]) => playlistSendsLights(plan(items), PARTS);
    expect(sends([heading('a', 'part-worship'), deck('x')])).toBe(true);
    expect(sends([heading('a', 'part-worship', { presetId: null }), deck('x')])).toBe(false);
    expect(sends([deck('x', { trigger: [{ do: 'lights', presetId: 'low' }] })])).toBe(true);
    expect(sends([deck('x', { skipped: true, trigger: [{ do: 'lights', presetId: 'low' }] })])).toBe(false);
  });
});

describe('what the lights were not sent for', () => {
  it('names the headings that move them a scene, and not one with a scene of its own', () => {
    const row = (id: string, presetId: string, more: object = {}) =>
      ({ id, kind: 'trigger', title: id, actions: [{ do: 'lights', presetId }], ...more }) as PlaylistItem;
    const items = [
      row('Ran', 'next'),
      row('Sermon', 'next'),
      row('Response', 'own'),
      row('Left', 'next', { skipped: true }),
      row('End', 'next'),
    ];
    const s = {
      live: 0,
      cues: [{ itemIndex: 4 }],
      ran: { by: { Ran: {}, End: {} } },
      resolved: { playlist: { items }, midiPresets: [{ id: 'next', step: 'next' }, { id: 'own' }] },
    } as unknown as LiveState;
    expect(scenesJumpedOver(s)).toEqual(['Sermon']);
    expect(scenesJumpedOver({ ...s, live: undefined })).toEqual([]);
  });
});
