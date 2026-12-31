import {
  DEFAULT_SURFACES,
  type KeyMap,
  SERVICE_COUNTDOWN_TIMER_ID,
  type SurfaceSettings,
} from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { presetUsersText } from '../src/lib/presetUse.ts';
import { useLibrary } from '../src/state/library.ts';
import { actionText, argKind, shownNumber, withNumber } from '../src/views/settings/actions.ts';

const preset = {
  id: 'full',
  name: 'Lights: Full',
  cues: [{ id: 'c', channel: 1, type: 'noteOn' as const, number: 48, value: 1 }],
};
const surfaces: SurfaceSettings = {
  ...DEFAULT_SURFACES,
  messagePresets: ['Wrap up', 'Slow down'],
  midiPresets: [preset],
};

describe('what an action names (Keyboard, Stream Deck and MIDI pages)', () => {
  beforeEach(() => {
    const { data } = useLibrary.getState();
    useLibrary.setState({ data: { ...data, settings: { ...data.settings, surfaces } } });
  });

  it('counts sections, slides, items and saved messages from 1, whatever the action stores', () => {
    for (const id of ['goToSection', 'goToSlide', 'goToItem', 'goToSlideItem', 'messagePreset'] as const) {
      expect(shownNumber({ id }), id).toBe(1);
      expect(shownNumber(withNumber(id, 3)), id).toBe(3);
    }
    expect(withNumber('goToSection', 3)).toEqual({ id: 'goToSection', arg: 2 });
    expect(withNumber('goToSlide', 3)).toEqual({ id: 'goToSlide', arg: 3 });
  });

  it('puts an action in words', () => {
    expect(actionText({ id: 'goToSection', arg: 0 })).toBe('Go to section 1');
    expect(actionText({ id: 'messagePreset', arg: 1 })).toBe('Send saved message: Slow down');
    expect(actionText({ id: 'midiPreset', arg: 'lights: full' })).toMatch(/: Lights: Full$/);
    expect(actionText({ id: 'timerStart', arg: SERVICE_COUNTDOWN_TIMER_ID })).toMatch(
      /: Countdown to the service$/,
    );
    expect(argKind('next')).toBeUndefined();
  });

  it('names what uses a lighting preset', () => {
    const lights = [{ do: 'lights', presetId: 'full' }];
    const lib = {
      playlists: [
        { id: 'l', name: 'Sunday', items: [{ id: 'a', kind: 'trigger', title: '', actions: lights }] },
        { id: 'm', name: 'Evening', items: [{ id: 'b', kind: 'header', title: 'Worship' }] },
      ],
      settings: { serviceParts: [{ id: 'w', name: 'Worship', kind: 'worship', presetId: 'full' }] },
    } as unknown as Parameters<typeof presetUsersText>[1];
    const keys: KeyMap = { F9: { id: 'midiPreset', arg: 'Lights: Full' }, F10: { id: 'next' } };
    expect(presetUsersText(preset, lib, keys, surfaces)).toBe(
      'the section “Worship” and the playlist “Sunday” and a key or MIDI mapping',
    );
    expect(presetUsersText({ id: 'none', name: 'None' }, lib, keys, surfaces)).toBe('');
  });
});
