import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioSettings, Output, SurfaceSettings } from '@ordo/domain';
import { EMPTY_SETTINGS } from '../src/core/libraryStore.ts';
import { inRoom } from '../src/core/storeKeys.ts';
import { settingsPages } from '../src/lib/settingsPages.ts';
import { stillLive } from '../src/lib/startService.ts';
import { endServiceText } from '../src/lib/whoseService.ts';
import { forgetComputer, keepComputer, onThisComputer, settingsHere } from '../src/state/computer.ts';
import { isForgotten } from '../src/state/room.ts';
import { chosenRoom, rememberRoom } from '../src/state/roomKey.ts';

/** What the booth makes of rooms (design/39 §4, §5) without a page: e2e/rooms.spec.ts has the pages. */

let kept: Map<string, string>;
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  forgetComputer();
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetComputer();
});

const screen = (label: string) => ({ label }) as unknown as NonNullable<Output['screen']>;
const out = (id: string, s?: string) => ({ id, name: id, ...(s ? { screen: screen(s) } : {}) }) as Output;

describe('what belongs to the computer', () => {
  it('a computer that said nothing uses what the hub has', () => {
    const outputs = [out('a', 'HDMI 1')];
    expect(onThisComputer('outputs', outputs)).toBe(outputs);
    expect(settingsHere(EMPTY_SETTINGS)).toEqual(EMPTY_SETTINGS);
  });

  it('the monitor of a screen stays here; the rest of the change goes to the hub without it', () => {
    const base = [out('a', 'HDMI 1'), out('b')];
    const to = keepComputer('outputs', [{ ...out('a', 'HDMI 2'), name: 'Left' }, out('b')], base);
    expect(to?.value).toEqual([{ ...out('a', 'HDMI 1'), name: 'Left' }, out('b')]);
    expect(onThisComputer('outputs', base).map((o) => o.screen)).toEqual([screen('HDMI 2'), undefined]);
  });

  it('a change of only that is not for the hub at all, and Automatic is a choice like the others', () => {
    const base = [out('a', 'HDMI 1')];
    expect(keepComputer('outputs', [out('a')], base)).toBeUndefined();
    expect(onThisComputer('outputs', base)[0]!.screen).toBeUndefined();
    // It is there after the page is loaded again.
    forgetComputer();
    expect(onThisComputer('outputs', base)[0]!.screen).toBeUndefined();
  });

  it('MIDI and the preview speakers stay here, volume and keys do not', () => {
    const s = { midiEnabled: false, midi: [], keyboard: [] } as unknown as SurfaceSettings;
    expect(keepComputer('surfaces', { ...s, midiEnabled: true }, s)).toBeUndefined();
    expect(onThisComputer('surfaces', s).midiEnabled).toBe(true);
    const a = { masterDb: 0 } as AudioSettings;
    const to = keepComputer('audio', { ...a, masterDb: -6, previewDeviceId: 'usb' }, a);
    expect(to?.value).toEqual({ masterDb: -6 });
    expect(onThisComputer('audio', { ...a, masterDb: -6 })).toEqual({ masterDb: -6, previewDeviceId: 'usb' });
  });

  it('what is put over the hub’s settings is never taken for the hub’s own', () => {
    const base = [out('a', 'HDMI 1')];
    keepComputer('outputs', [out('a', 'HDMI 2')], base);
    const here = onThisComputer('outputs', base);
    keepComputer('outputs', [out('a', 'HDMI 3')], here);
    expect(onThisComputer('outputs', here)[0]!.screen).toEqual(screen('HDMI 3'));
  });

  it('a damaged copy is as none', () => {
    kept.set('ordo.computer', '{"surfaces":{"midi":3},"monitors":[]}');
    const s = { midi: [] } as unknown as SurfaceSettings;
    expect(onThisComputer('surfaces', s)).toBe(s);
  });
});

describe('the room of a computer', () => {
  it('is kept in the browser until it is forgotten', () => {
    expect(chosenRoom()).toBeUndefined();
    rememberRoom('hall');
    expect(chosenRoom()).toBe('hall');
    rememberRoom(undefined);
    expect(chosenRoom()).toBeUndefined();
  });

  it('keeps its copies apart from another room’s, and the first where it was', () => {
    expect([inRoom('core', undefined), inRoom('core', 'hall')]).toEqual(['core', 'core@hall']);
  });

  it('the Rooms page is there from the second room on', () => {
    const has = (rooms: boolean) => settingsPages('full', undefined, rooms).some(([k]) => k === 'rooms');
    expect([has(false), has(true)]).toEqual([false, true]);
    expect(settingsPages('edit', undefined, true).some(([k]) => k === 'rooms')).toBe(false);
  });
});

describe('what is said of another room', () => {
  it('one that shares the equipment can be ended from here, unless it runs on its own computer', () => {
    const l = stillLive('Chinese', 'English', { name: 'Sunday' });
    expect(l).toMatchObject({ title: 'English is still live', end: true });
    expect(l.text).toContain('with “Sunday”, and it uses the same equipment as Chinese');
    expect(stillLive('Chinese', 'English', { name: '', alone: true })).toMatchObject({
      end: false,
      text: expect.stringContaining('end it there'),
    });
  });

  it('End service names the room, in a church that has some', () => {
    const clock = { timeZone: 'UTC', clock24h: true };
    const own = { here: true } as never;
    expect(endServiceText('Sunday', own, clock)).toMatchObject({
      title: 'End service',
      text: 'Clear every screen and end “Sunday”?',
    });
    expect(endServiceText('Sunday', own, clock, 'Hall')).toMatchObject({
      title: 'End the service in Hall',
      text: 'Clear every screen of Hall and end “Sunday”?',
    });
  });

  it('a service is taken for forgotten after half a day', () => {
    const at = 1_000_000;
    const live = { room: 'main', name: '', at };
    expect([12, 13].map((h) => isForgotten(live, at + h * 3_600_000))).toEqual([false, true]);
    expect(isForgotten({ room: 'main', name: '' }, at)).toBe(false);
  });
});
