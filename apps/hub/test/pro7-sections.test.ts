/**
 * design/47 §8: the headings of imported playlists as sections. The export is made up, with the faults of a real one: a macro
 * that sits on a song goes where the song goes, so a set gets the other set's, none, or its own twice.
 */
import {
  LOOK_STAGE,
  lightSteps,
  partActions,
  type Playlist,
  type Presentation,
  withOfferedParts,
  withOfferedSections,
} from '@ordo/domain';
import type { Pro7Macro, Pro7MacroUse } from '@ordo/importers';
import { describe, expect, it } from 'vitest';
import type { Library } from '../src/library.ts';
import { Pro7Configuration, type Pro7Linked } from '../src/pro7Config.ts';
import { headingName, kindOfHeading } from '../src/pro7Sections.ts';

const macro = (uuid: string, name: string, more: Partial<Pro7Macro>): Pro7Macro => ({
  uuid,
  name,
  cues: [],
  lost: [],
  ...more,
});
const timer = (minutes: number) => ({
  uuid: `t${minutes}`,
  name: `${minutes} min`,
  lengthMs: minutes * 60_000,
});
const look = (id: string) => ({ stageLook: { id, name: id } });
const macros = [
  macro('next', 'Next Lighting Scene', {
    cues: [{ id: 'c', channel: 1, type: 'noteOn', number: 72, value: 1 }],
  }),
  macro('pre', 'Pre-Service', {
    countdownTo: '09:30',
    plays: { uuid: 'M', name: 'Before' },
    ...look('before'),
  }),
  macro('set1', 'Worship Set 1', {
    timer: timer(20),
    clearsMessages: true,
    clearsMusic: true,
    ...look('set1'),
  }),
  macro('set2', 'Worship Set 2', { timer: timer(10), clearsMessages: true, ...look('set2') }),
  macro('ann', 'Announcements', { clearsBackground: true, ...look('notes') }),
  macro('talk', 'Sermon', { timer: timer(35), ...look('talk') }),
  macro('guest', 'Sermon Guest', { timer: timer(35), ...look('guest') }),
];

const deck = (id: string, kind: 'slides' | 'song' = 'slides', objects: unknown[] = [{ id: 'o' }]) =>
  ({
    id,
    kind,
    title: id,
    sections: [{ id: `${id}-s`, slides: [0, 1].map((i) => ({ id: `${id}-${i}`, objects })) }],
  }) as unknown as Presentation;
/** What the first slide of each deck fires. The songs have the macro of the set they were made for. */
const fires: Record<string, string> = {
  start: 'pre',
  light: 'next',
  one: 'set1',
  uno: 'set1',
  two: 'set2',
  news: 'ann',
  sermon: 'talk',
  visitor: 'guest',
};
const songs = ['one', 'uno', 'two', 'plain'];

type Service = { first: string[]; response: string[]; sermon?: string };
/** Nine services: the usual ones, and those in which songs brought the wrong macro, none, or the same one again. */
const services: Service[] = [
  { first: ['one', 'plain'], response: ['two'] },
  { first: ['one', 'plain'], response: ['two'], sermon: 'visitor' },
  { first: ['two', 'one'], response: ['plain'] },
  { first: ['plain', 'plain'], response: ['two', 'plain'] },
  { first: ['one', 'uno'], response: ['two'] },
  { first: ['uno', 'one'], response: ['one'] },
  { first: ['plain', 'one'], response: ['two', 'two'] },
  { first: ['one'], response: ['plain'] },
  { first: ['uno', 'plain'], response: ['two'] },
];
function service(s: Service, n: number): Playlist {
  const items: unknown[] = [];
  const add = (...of: string[]) => {
    for (const x of of)
      items.push(
        x.startsWith('#')
          ? { id: `${n}-${items.length}`, kind: 'header', title: x.slice(1) }
          : { id: `${n}-${items.length}`, kind: 'presentation', presentationId: x },
      );
  };
  add('#Pre-Service-9:00a', 'start', 'welcome');
  add('#Worship-9:30a', 'light', ...s.first);
  add('#Announcements-9:50a', 'light', 'news', 'offering');
  add('#Sermon-10:00a', s.sermon ?? 'sermon');
  add('#Response Worship (10:35)', 'light', ...s.response);
  add('#Post Service', 'light', 'thanks');
  return { id: `p${n}`, name: `Sunday ${n}`, items } as unknown as Playlist;
}

function church() {
  const settings: Record<string, unknown> = {
    surfaces: { midiPresets: [], messagePresets: [], midiEnabled: true },
    looks: [LOOK_STAGE],
    general: {},
    music: [{ id: 'before', name: 'Before', songs: [] }],
    serviceParts: undefined,
  };
  const rows = new Map<string, unknown>();
  const lib = {
    getSetting: (k: string) => settings[k],
    putSetting: (k: string, v: unknown) => {
      settings[k] = v;
    },
    getInternal: (k: string) => rows.get(k),
    putInternal: (k: string, v: unknown) => rows.set(k, v),
  } as unknown as Library;
  const c = new Pro7Configuration(lib);
  const stageLooks = ['before', 'set1', 'set2', 'notes', 'talk', 'guest'].map((id) => ({
    ...LOOK_STAGE,
    id,
  }));
  c.apply({ macros, stageLooks, messages: [] }, true, () => {});
  const run = (of: Service[] = services) => {
    const playlists = of.map(service);
    const names = [...Object.keys(fires), 'plain', 'welcome', 'offering', 'thanks'];
    const presentations = names.map((id) =>
      deck(id, songs.includes(id) ? 'song' : 'slides', id === 'light' || id === 'start' ? [] : undefined),
    );
    const macroUses: Pro7MacroUse[] = Object.entries(fires).map(([p, uuid]) => ({
      presentationId: p,
      slideId: `${p}-0`,
      uuid,
      name: '',
    }));
    const log: string[] = [];
    const linked = c.link({ presentations, playlists, macroUses }, true, (l) => log.push(l));
    return { playlists, linked, log };
  };
  const parts = () => (settings.serviceParts as import('@ordo/domain').ServicePart[] | undefined) ?? [];
  const take = (r: { playlists: Playlist[]; linked: Pro7Linked }) => {
    const { sections } = r.linked;
    settings.serviceParts = withOfferedParts(parts(), sections!.parts);
    return r.playlists.map((p) => {
      const to = sections!.playlists.find((x) => x.playlistId === p.id);
      return (to && withOfferedSections(p, to)) ?? p;
    });
  };
  return { settings, run, take, parts };
}
/** What each section of a playlist does, in short. */
const does = (p: Playlist, parts: ReturnType<ReturnType<typeof church>['parts']>) =>
  p.items.flatMap((it, i) => {
    if (it.kind !== 'header') return [];
    const actions = partActions(p, i, parts);
    const say = actions.map((a) =>
      a.do === 'stageLook'
        ? a.lookId
        : a.do === 'stageTimer'
          ? `${a.lengthMs / 60_000} min`
          : a.do === 'lights'
            ? 'lights'
            : a.do === 'countdown' && a.timer.kind === 'countdownTo'
              ? a.timer.timeOfDay
              : a.do === 'music'
                ? (a.play ?? 'fade')
                : a.do === 'clear'
                  ? a.what
                  : a.do,
    );
    return [`${it.title}: ${say.join(', ')}`];
  });

describe('headings of an import as sections', () => {
  it('every section does its own once, whatever its first song brought', () => {
    const { run, take, parts, settings } = church();
    const r = run();
    expect(r.linked.sections!.parts.map((p) => [p.id, p.name, p.kind])).toEqual([
      ['part-before', 'Pre-service', 'before'],
      ['part-worship', 'Worship', 'worship'],
      ['part-announcements', 'Announcements', 'announcements'],
      ['part-sermon', 'Sermon', 'sermon'],
      ['pro7-part-response-worship', 'Response Worship', 'worship'],
      ['part-after', 'Post Service', 'after'],
    ]);
    // The preset was marked as it was added, by its name.
    expect(r.linked.sections!.steps).toEqual([]);
    const taken = take(r);
    const { midiPresets } = settings.surfaces as { midiPresets: [] };
    taken.forEach((p, n) => {
      expect(does(p, parts())).toEqual([
        'Pre-Service-9:00a: before, 09:30, before',
        'Worship-9:30a: messages, set1, 20 min, fade, lights',
        'Announcements-9:50a: background, notes, lights',
        `Sermon-10:00a: background, ${services[n]!.sermon ? 'guest' : 'talk'}, 35 min`,
        'Response Worship (10:35): messages, set2, 10 min, fade, lights',
        'Post Service: lights',
      ]);
      // Nothing is left on a song or deck, no trigger slide is in the list, and the lights go on four times.
      for (const it of p.items) {
        expect(it.kind).not.toBe('trigger');
        expect(Object.keys(it)).not.toContain('trigger');
        expect(Object.keys(it)).not.toContain('stageTimer');
        expect(Object.keys(it)).not.toContain('countdownTimer');
      }
      const steps = p.items.map((_, i) => lightSteps(partActions(p, i, parts()), midiPresets));
      expect(steps.reduce((a, b) => a + b)).toBe(4);
    });
  });

  it('asked once: the next import does the same by itself, until something new comes', () => {
    const { run, take, parts } = church();
    take(run());
    // One Sunday alone, in which the first song has the macro of the other set.
    const next = run([services[2]!]);
    expect(next.linked.sections).toBeUndefined();
    expect(does(next.playlists[0]!, parts())[1]).toBe('Worship-9:30a: messages, set1, 20 min, fade, lights');
    expect(next.playlists[0]!.items.some((it) => it.kind === 'trigger')).toBe(false);
    // What was changed in ordo since stays.
    parts().find((p) => p.id === 'part-worship')!.minutes = 25;
    expect(does(run([services[0]!]).playlists[0]!, parts())[1]).toContain('25 min');
    // The deck of somebody who was never there before.
    const own = fires.offering;
    fires.sermon = 'set2';
    try {
      expect(run([services[0]!]).linked.sections).toBeDefined();
    } finally {
      fires.sermon = 'talk';
      if (own === undefined) delete fires.offering;
    }
  });

  it('not taken: the trigger slides are rows, and each item does what its first slide did', () => {
    const { run } = church();
    const { playlists, linked } = run([services[0]!]);
    expect([...linked.gone].sort()).toEqual(['light', 'start']);
    const [p] = playlists;
    expect(p!.items.filter((it) => it.kind === 'trigger').map((it) => it.title)).toEqual([
      'Pre-Service',
      ...Array(4).fill('Next Lighting Scene'),
    ]);
    expect(p!.items.find((it) => it.kind === 'presentation' && it.presentationId === 'one')).toMatchObject({
      trigger: [{ do: 'clear', what: 'messages' }, { do: 'stageLook', lookId: 'set1' }, { do: 'music' }],
      stageTimer: { lengthMs: 1_200_000, pastZero: false },
    });
  });

  it('offers nothing where no heading has anything to do', () => {
    const { run } = church();
    const was = { ...fires };
    for (const k of Object.keys(fires)) delete fires[k];
    try {
      expect(run().linked.sections).toBeUndefined();
    } finally {
      Object.assign(fires, was);
    }
  });

  it('a playlist somebody has changed since: only the headings that are still there', () => {
    const { run } = church();
    const r = run([services[0]!]);
    const to = r.linked.sections!.playlists[0]!;
    const p = r.playlists[0]!;
    const less = { ...p, items: p.items.filter((it) => it.id !== to.headers[1]!.id) };
    expect(withOfferedSections(less, to)!.items.filter((it) => it.kind === 'header' && it.part)).toHaveLength(
      5,
    );
    const done = withOfferedSections(p, to)!;
    expect(withOfferedSections(done, to)).toBeUndefined();
  });
});

it('reads a heading without its time', () => {
  for (const [title, name] of [
    ['Worship-9:30a', 'Worship'],
    ['Worship - 9:30 AM', 'Worship'],
    ['10:35 Response Worship (long)', 'Response Worship'],
    ['Sermon @ 10.05', 'Sermon'],
    ['Psalm 23', 'Psalm 23'],
    ['9am Service', 'Service'],
    ['4 Announcements', '4 Announcements'],
  ])
    expect(headingName(title!)).toBe(name);
  expect(
    ['Pre-Service', 'Post Service', 'Response Worship', 'Message', 'News', 'Offering', 'Worship Night'].map(
      kindOfHeading,
    ),
  ).toEqual(['before', 'after', 'worship', 'sermon', 'announcements', undefined, 'worship']);
});
