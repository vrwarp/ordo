import {
  type LiveEvent,
  type LiveState,
  type MidiPreset,
  type PlaylistItem,
  resolvePlaylist,
} from '@ordo/domain';
import { initialState, reduce } from '@ordo/live-state';
import { describe, expect, it } from 'vitest';
import { isLiveStep, midiDestinationKey, sendsLights, TriggerLights } from '../src/lib/midiOut.ts';

const note = (number: number, value = 127) => ({
  id: `n${number}`,
  channel: 1,
  type: 'noteOn' as const,
  number,
  value,
});
const presets: MidiPreset[] = [
  { id: 'next', name: 'Next scene', step: 'next', cues: [note(72)] },
  { id: 'back', name: 'Previous scene', step: 'prev', cues: [note(71)] },
  { id: 'blue', name: 'Blue', cues: [note(48, 1), note(49, 1)] },
  { id: 'gold', name: 'Gold', cues: [note(48, 2)] },
];
const lights = (...ids: string[]) => ids.map((presetId) => ({ do: 'lights' as const, presetId }));
const deck = {
  id: 'D',
  rev: 1,
  title: 'Deck',
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: 's', label: 'A', slides: ['1', '2'].map((id) => ({ id, objects: [] })) }],
  arrangements: [],
};
const item = (id: string, ...ids: string[]) => ({
  id,
  kind: 'presentation',
  presentationId: 'D',
  ...(ids.length ? { trigger: lights(...ids) } : {}),
});
const header = (id: string, ...ids: string[]) => ({ id, kind: 'header', title: id, actions: lights(...ids) });

let at = 0;
/** A service and the window that sends its lights: `sent` are the numbers of the notes. */
function booth(...items: object[]) {
  const resolved = resolvePlaylist(
    {
      playlist: { id: 'P', name: 'P', items: items as PlaylistItem[] },
      presentation: () => deck,
      media: () => undefined,
      fonts: () => [],
      looks: [],
      midiPresets: presets,
      general: { churchName: '', ccliLicense: '', timeZone: 'UTC' } as never,
    },
    'P',
    { digest: (p) => p.join('|') },
  );
  const out = new TriggerLights();
  let s: LiveState = initialState();
  const show = (next: LiveState, catchUp = false) => {
    const got = out.onChange(s, next, catchUp);
    s = next;
    return got.map((d) => d.cue.number);
  };
  const after = (from: LiveState, ...events: LiveEvent[]) => events.reduce(reduce, from);
  const go = (cueIndex: number): LiveEvent => ({ k: 'go', cueIndex, at: ++at }) as LiveEvent;
  return {
    out,
    show,
    after,
    go,
    state: () => s,
    do: (...events: LiveEvent[]) => show(after(s, ...events)),
    start: () => show(after(s, { k: 'goLive', resolved, at: ++at } as LiveEvent)),
    names: (...events: LiveEvent[]) => out.onChange(s, after(s, ...events)).map((d) => d.source),
  };
}

describe('midiDestinationKey', () => {
  it('groups note/cc by device, channel, type, and number', () => {
    expect(midiDestinationKey(note(48, 1))).toBe('|1|noteOn|48');
    expect(midiDestinationKey(note(49, 1))).toBe('|1|noteOn|49');
  });

  it('groups programChange by device and channel regardless of program number', () => {
    expect(midiDestinationKey({ deviceName: 'QuickQ', channel: 1, type: 'programChange', number: 5 })).toBe(
      'quickq|1|programChange',
    );
    expect(midiDestinationKey({ deviceName: ' quickq ', channel: 1, type: 'programChange', number: 9 })).toBe(
      'quickq|1|programChange',
    );
  });
});

describe('midiCuesOnChange', () => {});

describe('the lights of triggers', () => {
  it('go once as something begins, and only what says how they are when it begins again', () => {
    const b = booth(item('a'), header('W', 'next'), item('b', 'blue'), header('S', 'next'), item('c'));
    b.start();
    expect(b.do(b.go(0))).toEqual([]);
    expect(b.do(b.go(2))).toEqual([72, 48, 49]);
    expect(b.do(b.go(3))).toEqual([]);
    expect(b.do(b.go(4))).toEqual([72]);
    expect(b.do(b.go(2))).toEqual([48, 49]);
    expect(b.do(b.go(4))).toEqual([]);
    expect(b.do({ k: 'trigger.run', itemId: 'W', at: 1 })).toEqual([72]);
  });

  it('a GO that is taken back and shown again, or that the hub counts later, is sent once', () => {
    const b = booth(item('a'), header('W', 'next'), item('b'), header('S', 'gold'), item('c'));
    b.start();
    b.do(b.go(0));
    const was = b.state();
    const mine = b.after(was, b.go(2));
    expect(b.show(mine)).toEqual([72]);
    expect(b.show(was)).toEqual([]);
    expect(b.show(mine)).toEqual([]);
    // Somebody else's came first, so that mine is the second run and not the first.
    b.show(was);
    const other = b.after(was, { k: 'trigger.run', itemId: 'S', at: 1 });
    expect(b.show(other)).toEqual([48]);
    expect(b.show(b.after(other, b.go(2)))).toEqual([]);
  });

  it('what ran before this window looked, or while it was away, is not sent afterwards', () => {
    const b = booth(item('a'), header('W', 'next'), item('b'), header('S', 'next'), item('c'));
    b.start();
    const away = b.after(b.state(), b.go(0), b.go(2));
    expect(b.show(away, true)).toEqual([]);
    expect(b.do(b.go(3))).toEqual([]);
    expect(b.do(b.go(4))).toEqual([72]);
  });

  it('scenes moved by hand: each press, also two that come in one', () => {
    const b = booth(item('a', 'next'));
    b.start();
    b.do(b.go(0));
    const step = (by: -1 | 0 | 1): LiveEvent => ({ k: 'lights.step', by, at: ++at });
    expect(b.do(step(1))).toEqual([72]);
    expect(b.do(step(1), step(1))).toEqual([72, 72]);
    expect(b.do(step(-1), step(1))).toEqual([71, 72]);
    expect(b.do(step(0))).toEqual([]);
  });

  it('the end of a rehearsal sends nothing, and the service then sends all of it', () => {
    const b = booth(item('a', 'next'), item('b', 'next'));
    b.start();
    b.do({ k: 'rehearse', on: true, at: ++at });
    expect(b.do(b.go(0))).toEqual([72]);
    expect(b.do(b.go(2))).toEqual([72]);
    expect(b.do({ k: 'rehearse', on: false, at: ++at })).toEqual([]);
    expect(b.do(b.go(0))).toEqual([72]);
  });

  it('a service after another starts from nothing', () => {
    const b = booth(item('a', 'next'));
    b.start();
    expect(b.do(b.go(0))).toEqual([72]);
    b.do({ k: 'endService', at: ++at } as LiveEvent);
    b.start();
    expect(b.do(b.go(0))).toEqual([72]);
  });

  it('where a section and its item set the same light, the item does; a scene on is never dropped', () => {
    const b = booth(item('x'), header('W', 'blue', 'next'), item('b', 'gold', 'next'));
    b.start();
    b.do(b.go(0));
    expect(b.do(b.go(2))).toEqual([49, 72, 48, 72]);
  });

  it('says in the log what sent it', () => {
    const b = booth(item('x'), header('Worship', 'next'), item('b', 'gold'));
    b.start();
    b.do(b.go(0));
    const names = b.names(b.go(2));
    expect(names[0]).toBe('Worship: Next scene');
    expect(names[1]).toMatch(/: Gold$/);
    expect(sendsLights(b.state())).toBe(true);
    expect(isLiveStep(b.state(), presets[0]!)).toBe(true);
    expect(isLiveStep(b.state(), presets[2]!)).toBe(false);
    expect(isLiveStep(initialState(), presets[0]!)).toBe(false);
  });
});
