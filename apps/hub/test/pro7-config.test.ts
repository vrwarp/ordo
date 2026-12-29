import { DEFAULT_LOOKS, LOOK_STAGE, type Playlist, type Presentation } from '@ordo/domain';
import { type Pro7Config, remapMediaIds } from '@ordo/importers';
import { afterEach, describe, expect, it } from 'vitest';
import { Pro7Configuration } from '../src/pro7Config.ts';
import { EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub } from './helpers.ts';

type Settings = ReturnType<TestHub['lib']['getSettings']>;

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const cue = (number: number) => ({ id: `c${number}`, channel: 1, type: 'noteOn' as const, number, value: 1 });
const config: Pro7Config = {
  macros: [
    { uuid: 'next', name: 'Next Lighting Scene', cues: [cue(72)], lost: [] },
    { uuid: 'pre', name: 'Pre-Service', cues: [], countdownTo: '09:30', lost: ['audio playlist "Music"'] },
    { uuid: 'set1', name: 'Worship Set 1', cues: [], clearsMessages: true, clearsBackground: true, lost: [] },
  ],
  stageLooks: [{ ...LOOK_STAGE, id: 'pro7-stage-1', name: 'Sermon' }],
  messages: ['Move the blue car'],
  ccliLicense: '123',
};
const deck = (id: string) =>
  ({
    id,
    title: id,
    sections: [{ id: `${id}-s`, slides: [{ id: `${id}-1`, objects: [] }] }],
  }) as unknown as Presentation;
const playlist = (...ids: string[]) =>
  ({
    id: 'pl',
    name: 'pl',
    items: ids.map((p, i) =>
      p === '-'
        ? { id: `i${i}`, kind: 'header', name: 'H' }
        : { id: `i${i}`, kind: 'presentation', presentationId: p },
    ),
  }) as unknown as Playlist;
const use = (p: string, uuid: string, name = uuid) => ({ presentationId: p, slideId: `${p}-1`, uuid, name });

/** Just enough of the library: settings and internal rows. */
function fakeLib() {
  const settings = {
    surfaces: { midiPresets: [], messagePresets: [], midiEnabled: true },
    looks: [...DEFAULT_LOOKS],
    general: {},
  } as unknown as Settings;
  const internal = new Map<string, unknown>();
  const lib = {
    getSetting: (k: keyof Settings) => settings[k],
    putSetting: (k: keyof Settings, v: never) => {
      settings[k] = v;
    },
    getInternal: (k: string) => internal.get(k),
    putInternal: (k: string, v: unknown) => internal.set(k, v),
  };
  return { settings, c: new Pro7Configuration(lib as never) };
}
const midiOf = (p: Presentation) => p.sections[0]!.slides[0]!.midi;
const countdowns = (pl: Playlist) =>
  pl.items
    .map((it) => (it.kind === 'presentation' ? it.countdownTimer : undefined))
    .map((t) => (t?.kind === 'countdownTo' ? t.timeOfDay : ''));

describe('ProPresenter Configuration in the settings', () => {
  it('adds once, and keeps what the venue changed', () => {
    const { settings, c } = fakeLib();
    expect(c.apply(config, true, () => {})).toEqual({
      lightingPresets: ['Next Lighting Scene'],
      stageLooks: ['Sermon'],
      messages: ['Move the blue car'],
      ccliLicense: true,
    });
    settings.surfaces.midiPresets[0]!.cues[0]!.number = 99;
    settings.looks.at(-1)!.name = 'Mine';
    expect(c.apply(config, true, () => {})).toEqual({ lightingPresets: [], stageLooks: [], messages: [] });
    expect(settings.surfaces.midiPresets).toHaveLength(1);
    expect(settings.surfaces.midiPresets[0]!.cues[0]!.number).toBe(99);
    expect(settings.looks.at(-1)!.name).toBe('Mine');
    expect(settings.looks).toHaveLength(DEFAULT_LOOKS.length + 1);
  });

  it('links slides and items that fire its macros', () => {
    const { c } = fakeLib();
    c.apply(config, true, () => {});
    const log: string[] = [];
    const presentations = ['trigger', 'loop', 'song', 'light', 'after'].map(deck);
    const pl = playlist('trigger', '-', 'loop', 'song', 'light', 'after');
    const macroUses = [
      use('trigger', 'pre'),
      use('song', 'set1'),
      use('light', 'next'),
      use('after', 'gone'),
    ];
    c.link({ presentations, playlists: [pl], macroUses }, (m) => log.push(m));
    expect(midiOf(presentations[3]!)).toEqual({ kind: 'preset', presetId: 'pro7-macro-next' });
    expect(midiOf(presentations[2]!)).toBeUndefined();
    expect(presentations[2]!.sections[0]!.slides[0]!.clearBackground).toBe(true);
    // Up to the item whose macro clears the messages.
    expect(countdowns(pl)).toEqual(['09:30', '', '09:30', '', '', '']);
    expect(log.join('\n')).toContain('macro "Pre-Service" starts the music "Music": not imported');
    expect(log.find((l) => l.startsWith('[warn]'))).toContain('"gone"');
  });

  it('gives an item the timer of its macro or slide, from the slide that starts it', () => {
    const { c } = fakeLib();
    const twenty = { uuid: 't20', name: '20 min', lengthMs: 1_200_000, overruns: true as const };
    const ten = { uuid: 't10', name: '10 min', lengthMs: 600_000 };
    c.apply(
      {
        ...config,
        macros: [
          ...config.macros,
          { uuid: 'set', name: 'Set', cues: [], timer: twenty, lost: [] },
          { uuid: 'old', name: 'Old', cues: [], lost: ['timer "35 min"'] },
        ],
      },
      true,
      () => {},
    );
    const two = (p: Presentation) => {
      p.sections[0]!.slides.push({ id: `${p.id}-2`, objects: [] });
      return p;
    };
    const presentations = [
      deck('pre'),
      two({ ...deck('song'), kind: 'song' }),
      two(deck('talk')),
      deck('old'),
    ];
    const pl = playlist('pre', 'song', '-', 'talk', 'song', 'old');
    const log: string[] = [];
    c.link(
      {
        presentations,
        playlists: [pl],
        macroUses: [use('pre', 'pre'), use('song', 'set'), use('old', 'old')],
        timerUses: [
          { presentationId: 'talk', slideId: 'talk-2', timer: ten },
          { presentationId: 'song', slideId: 'song-2', timer: ten },
        ],
      },
      (m) => log.push(m),
    );
    const song = { lengthMs: 1_200_000 };
    expect(
      pl.items.map((it) => (it.kind === 'header' || it.kind === 'action' ? '-' : it.stageTimer)),
    ).toEqual([
      { timeOfDay: '09:30', pastZero: false },
      song,
      '-',
      { lengthMs: 600_000, startSlideId: 'talk-2', pastZero: false, warn: true },
      song,
      undefined,
    ]);
    const said = log.join('\n');
    expect(said).toContain('3 playlist item(s) have a stage timer');
    expect(said).toContain('a slide starts the timer "10 min": not imported, as "20 min" starts before it');
    expect(said).toContain('timers not imported: "Old"');
  });

  it('a countdown nothing clears goes no further than the next item', () => {
    const { c } = fakeLib();
    c.apply(config, true, () => {});
    const pl = playlist('trigger', '-', 'loop', 'song');
    c.link(
      { presentations: [deck('trigger')], playlists: [pl], macroUses: [use('trigger', 'pre')] },
      () => {},
    );
    expect(countdowns(pl)).toEqual(['09:30', '', '09:30', '']);
  });

  it('a slide starts the music its macro started, once ordo has it, and one that cleared the audio fades it', () => {
    const { settings, c } = fakeLib();
    c.apply(config, true, () => {});
    const run = (music?: { uuid: string; name: string }[]) => {
      const presentations = [deck('trigger'), deck('song'), deck('own')];
      const log: string[] = [];
      c.link(
        {
          presentations,
          playlists: [],
          macroUses: [use('trigger', 'pre')],
          musicUses: [
            { presentationId: 'song', slideId: 'song-1', clears: true },
            {
              presentationId: 'own',
              slideId: 'own-1',
              plays: { uuid: 'U', name: 'Later' },
              clears: true,
            },
          ],
          ...(music ? { music } : {}),
        },
        (m) => log.push(m),
      );
      return { acts: presentations.map((p) => p.sections[0]!.slides[0]!.onShow?.music), log: log.join() };
    };
    const without = run();
    expect(without.acts).toEqual([undefined, { fade: true }, { fade: true }]);
    expect(without.log).toContain('starts the music "Music": not imported');
    // Out of this import, or in the library from one before, also under its name alone.
    settings.music = [{ id: 'mine', name: 'music', songs: [] }];
    const now = run([{ uuid: 'U', name: 'Later' }]);
    expect(now.acts).toEqual([{ play: 'mine' }, { fade: true }, { play: 'pro7-music-U' }]);
    expect(now.log).not.toContain('not imported');
  });

  it('uses a preset of the same name without a Configuration, and keeps both of two triggers', () => {
    const { settings, c } = fakeLib();
    settings.surfaces.midiPresets.push({ id: 'mine', name: 'next lighting scene', cues: [cue(50)] });
    const p = deck('light');
    p.sections[0]!.slides[0]!.midi = { kind: 'cues', cues: [cue(48)] };
    const r = { presentations: [p], playlists: [], macroUses: [use('light', 'next', 'Next Lighting Scene')] };
    c.link(r, () => {});
    expect(midiOf(p)).toMatchObject({ kind: 'cues', cues: [{ number: 48 }, { number: 50 }] });
  });

  it('through the API: an editor cannot change the settings, an operator can', async () => {
    hub = await startHub({
      importers: {
        remapMediaIds,
        importPro7: () => ({
          presentations: [],
          playlists: [],
          media: [],
          log: [],
          protoVersion: 't',
          config,
        }),
      } as never,
    });
    for (const [pin, count] of [
      [EDIT_PIN, 0],
      [OPERATE_PIN, 1],
    ] as const) {
      const c = await login(hub.url, pin);
      const form = new FormData();
      form.set('file', new Blob([new Uint8Array([1])]), 'Any.pro');
      const res = await c.fetch('/import/pro7', { method: 'POST', body: form });
      expect(res.status).toBe(202);
      const { id } = (await res.json()) as { id: string };
      await expect
        .poll(async () => ((await (await c.fetch(`/jobs/${id}`)).json()) as { state: string }).state, {
          timeout: 10_000,
        })
        .toBe('done');
      const { log } = (await (await c.fetch(`/jobs/${id}`)).json()) as { log: string[] };
      const warned = log.filter((l) => l.includes('[warn]'));
      expect(warned).toEqual([expect.stringContaining(count ? 'MIDI is off' : 'was not taken over')]);
      expect(hub.lib.getSetting('surfaces').midiPresets).toHaveLength(count);
      expect(hub.lib.getSetting('looks').some((l) => l.id === 'pro7-stage-1')).toBe(count === 1);
    }
  });
});
