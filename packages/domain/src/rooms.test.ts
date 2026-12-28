import { describe, expect, it } from 'vitest';
import { DEFAULT_AUDIO, DEFAULT_SURFACES } from './defaults.ts';
import { forRoom, fromRoom, MAIN_ROOM, Room, settingId, settingIn, sharingWith } from './rooms.ts';
import type { AudioSettings, MidiCue, SurfaceSettings } from './schemas.ts';

const pair = (id: string, left: number) => ({ id, name: id, left, right: left + 1 });
const cue = (number: number): MidiCue =>
  ({ id: `c${number}`, type: 'noteOn', channel: 1, number, value: 1 }) as never;

describe('settings of a room (design/39 §5)', () => {
  it('names its own documents, and passes on the church’s and nobody else’s', () => {
    expect(settingId('audio', MAIN_ROOM)).toBe('audio');
    expect(settingId('audio', 'chapel')).toBe('audio@chapel');
    expect(settingIn('audio@chapel', 'chapel')).toBe('audio');
    expect(settingIn('audio@chapel', MAIN_ROOM)).toBeUndefined();
    expect(settingIn('audio', 'chapel')).toBeUndefined();
    expect(settingIn('audio', MAIN_ROOM)).toBe('audio');
    expect(settingIn('looks', 'chapel')).toBe('looks');
  });

  it('a stereo pair has one name and each room its channels', () => {
    const church: AudioSettings = {
      ...DEFAULT_AUDIO,
      masterDb: -3,
      pairs: [pair('band', 0), pair('voice', 2)],
    };
    const saved = fromRoom(
      'audio',
      {
        ...church,
        masterDb: -20,
        houseDeviceId: 'usb',
        musicFadeMs: 2000,
        pairs: [{ ...pair('band', 8), name: 'The band' }, pair('new', 4)],
      },
      church,
    );
    // The name, the new pair and the removed one are everybody's; the first room keeps its channels and its volume.
    expect(saved.church).toEqual({
      ...church,
      musicFadeMs: 2000,
      pairs: [{ ...pair('band', 0), name: 'The band' }, pair('new', 4)],
    });
    expect(saved.own).toMatchObject({ masterDb: -20, houseDeviceId: 'usb', pairs: { band: [8, 9] } });
    const chapel = forRoom('audio', saved.church, saved.own);
    expect(chapel).toMatchObject({ masterDb: -20, houseDeviceId: 'usb' });
    // The music's fade is the church's.
    expect(saved.own).not.toHaveProperty('musicFadeMs');
    expect(chapel.musicFadeMs).toBe(2000);
    expect(chapel.pairs).toEqual([{ ...pair('band', 8), name: 'The band' }, pair('new', 4)]);
  });

  it('a lighting preset has one name and each room its cues', () => {
    const preset = (id: string, n: number) => ({ id, name: id, cues: [cue(n)] });
    const church: SurfaceSettings = {
      ...DEFAULT_SURFACES,
      midiPresets: [preset('full', 1), preset('half', 2)],
    };
    const saved = fromRoom(
      'surfaces',
      { ...church, messagePresets: ['Slower'], midiPresets: [preset('full', 1), preset('half', 7)] },
      church,
    );
    expect(saved.church).toEqual({ ...church, messagePresets: ['Slower'] });
    expect(saved.own).toEqual({ midiPresets: { half: { cues: [cue(7)] } } });
    expect(forRoom('surfaces', saved.church, saved.own).midiPresets).toEqual([
      preset('full', 1),
      preset('half', 7),
    ]);
    expect(forRoom('surfaces', church, undefined)).toEqual(church);
  });

  it('screens are a room’s alone, and so is whether backgrounds move', () => {
    expect(forRoom('outputs', [{ id: 'o' } as never], undefined)).toEqual([]);
    const m = fromRoom('motion', { enabled: true, moving: false }, { enabled: false, moving: true });
    expect(m).toEqual({ church: { enabled: true, moving: true }, own: { moving: false } });
    expect(forRoom('motion', m.church, m.own)).toEqual({ enabled: true, moving: false });
  });

  it('sharing equipment goes both ways', () => {
    const rooms = [
      Room.parse({ id: 'main', name: 'English' }),
      Room.parse({ id: 'zh', name: 'Chinese', shares: ['main'] }),
      Room.parse({ id: 'p', name: 'Practice' }),
    ];
    expect(sharingWith(rooms, 'main').map((r) => r.id)).toEqual(['zh']);
    expect(sharingWith(rooms, 'zh').map((r) => r.id)).toEqual(['main']);
    expect(sharingWith(rooms, 'p')).toEqual([]);
  });
});
