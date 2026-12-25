import type { MidiMapping } from '@ordo/domain';
import { DEFAULT_KEYMAP } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  type Action,
  type DeckView,
  deckPageNameProblem,
  defaultDeckPages,
  dialActions,
  faceKey,
  formatMidiAccessError,
  KeyboardDriver,
  keyFace,
  lcdText,
  learnFrom,
  MidiDriver,
  matchMidi,
  normalizeCombo,
  pageTarget,
  renameDeckPage,
  resolvePageTarget,
  wrapText,
} from './index.ts';

const ev = (
  code: string,
  mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {},
) => ({
  code,
  key: '',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe('normalizeCombo', () => {
  it('normalizes codes and modifiers', () => {
    expect(normalizeCombo(ev('KeyL', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+L');
    expect(normalizeCombo(ev('KeyL', { metaKey: true }))).toBe('Ctrl+L');
    expect(normalizeCombo(ev('Space'))).toBe('Space');
    expect(normalizeCombo(ev('F8', { shiftKey: true }))).toBe('Shift+F8');
    expect(normalizeCombo(ev('Digit1'))).toBe('Digit1');
    expect(normalizeCombo(ev('ArrowRight', { altKey: true }))).toBe('Alt+ArrowRight');
    expect(normalizeCombo({ ...ev(''), key: ' ' })).toBe('Space');
    expect(normalizeCombo({ ...ev(''), key: 'q' })).toBe('Q');
  });
});

class FakeTarget extends EventTarget {}
function keydown(
  target: EventTarget,
  code: string,
  init: { repeat?: boolean; shiftKey?: boolean; ctrlKey?: boolean; tagName?: string } = {},
) {
  const e = new Event('keydown', { cancelable: true });
  Object.assign(e, {
    code,
    key: '',
    ctrlKey: !!init.ctrlKey,
    metaKey: false,
    altKey: false,
    shiftKey: !!init.shiftKey,
    repeat: !!init.repeat,
    isComposing: false,
  });
  if (init.tagName) {
    // Simulate an event coming from a form field.
    Object.defineProperty(e, 'target', { value: { tagName: init.tagName, isContentEditable: false } });
  }
  target.dispatchEvent(e);
  return e;
}

describe('KeyboardDriver', () => {
  it('acts on no key while blocked (a modal dialog is open); keys behind the dialog lose their default', () => {
    const got: unknown[] = [];
    let blocked = true;
    const d = new KeyboardDriver(DEFAULT_KEYMAP, (a) => got.push(a), {
      now: () => 0,
      blocked: () => blocked,
    });
    const t = new FakeTarget();
    d.attach(t as unknown as Window);
    // In the dialog (`data-keys="off"`): left alone, default included (Space presses its focused button).
    const inDialog = {
      tagName: 'BUTTON',
      isContentEditable: false,
      closest: (s: string) => s === '[data-keys="off"]',
    };
    const press = (code: string, target: unknown) => {
      const e = new Event('keydown', { cancelable: true });
      Object.assign(e, { code, key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false });
      Object.assign(e, { repeat: false, isComposing: false });
      Object.defineProperty(e, 'target', { value: target });
      t.dispatchEvent(e);
      return e;
    };
    for (const code of ['Space', 'Enter', 'PageDown', 'Escape', 'F2'])
      expect(press(code, inDialog).defaultPrevented, code).toBe(false);
    // Behind it (the focus on Clear all, on the page): nothing at all, its default included, for a key that
    // would press or scroll a control or is a live key; other keys (Tab, a letter) keep theirs.
    const behind = { tagName: 'BUTTON', isContentEditable: false, closest: () => null };
    for (const code of ['Space', 'Enter', 'NumpadEnter', 'ArrowDown', 'PageDown', 'Home', 'F2', 'Escape'])
      expect(press(code, behind).defaultPrevented, code).toBe(true);
    for (const code of ['Tab', 'KeyQ']) expect(press(code, behind).defaultPrevented, code).toBe(false);
    expect(keydown(t, 'Space').defaultPrevented).toBe(true);
    expect(got).toEqual([]);
    blocked = false;
    expect(keydown(t, 'Space').defaultPrevented).toBe(true);
    expect(got).toEqual([{ id: 'next' }]);
    d.detach(t as unknown as Window);
  });

  it('dispatches mapped actions and prevents default', () => {
    const got: Action[] = [];
    const d = new KeyboardDriver(DEFAULT_KEYMAP, (a, src) => {
      expect(src).toBe('keyboard');
      got.push(a);
    });
    const t = new FakeTarget();
    d.attach(t as unknown as Window);
    const e = keydown(t, 'Space');
    expect(e.defaultPrevented).toBe(true);
    keydown(t, 'Digit3');
    keydown(t, 'F8', { shiftKey: true });
    keydown(t, 'KeyZ');
    expect(got).toEqual([{ id: 'next' }, { id: 'goToSlide', arg: 3 }, { id: 'mediaRestart' }]);
    d.detach(t as unknown as Window);
    keydown(t, 'Space');
    expect(got).toHaveLength(3);
  });

  it('ignores repeats except for navigation, and text fields', () => {
    const got: Action[] = [];
    const d = new KeyboardDriver(DEFAULT_KEYMAP, (a) => got.push(a), { now: () => 0 });
    const t = new FakeTarget();
    d.attach(t as unknown as Window);
    keydown(t, 'F2', { repeat: true });
    keydown(t, 'ArrowRight', { repeat: true });
    keydown(t, 'Space', { tagName: 'INPUT' });
    keydown(t, 'ShiftLeft', { shiftKey: true });
    expect(got).toEqual([{ id: 'next' }]);
    d.setMap({ KeyB: { id: 'clearAll' }, B: { id: 'logo' } });
    keydown(t, 'KeyB');
    expect(got.at(-1)).toEqual({ id: 'logo' });
  });

  it('only a text field keeps the keys while a service is live: a ticked box or a slider never takes GO (bug 5)', () => {
    const got: Action[] = [];
    let live = true;
    const d = new KeyboardDriver(DEFAULT_KEYMAP, (a) => got.push(a), { now: () => 0, live: () => live });
    const t = new FakeTarget();
    d.attach(t as unknown as Window);
    const from = (tagName: string, type?: string, code = 'Space') => {
      const e = new Event('keydown', { cancelable: true });
      Object.assign(e, { code, key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false });
      Object.assign(e, { repeat: false, isComposing: false });
      Object.defineProperty(e, 'target', { value: { tagName, type, isContentEditable: false } });
      t.dispatchEvent(e);
      return e;
    };
    // "Click = GO" and "Follow live" (checkboxes), the Size slider, a radio: Space is GO and the control keeps
    // its value (the key's default is prevented)
    for (const type of ['checkbox', 'range', 'radio', 'button', 'color']) {
      got.length = 0;
      expect(from('INPUT', type).defaultPrevented, type).toBe(true);
      expect(got, type).toEqual([{ id: 'next' }]);
    }
    got.length = 0;
    expect(from('INPUT', 'range', 'ArrowRight').defaultPrevented).toBe(true);
    expect(got).toEqual([{ id: 'next' }]);
    // every field one types in keeps its keys, and so does a list (its arrows choose)
    got.length = 0;
    for (const type of ['text', 'search', 'time', 'number', 'password', undefined])
      expect(from('INPUT', type).defaultPrevented, String(type)).toBe(false);
    expect(from('TEXTAREA').defaultPrevented).toBe(false);
    expect(from('SELECT').defaultPrevented).toBe(false);
    expect(got).toEqual([]);
    // with no service live the box and the slider are ordinary controls again (Settings by keyboard)
    live = false;
    expect(from('INPUT', 'checkbox').defaultPrevented).toBe(false);
    expect(from('INPUT', 'range', 'ArrowRight').defaultPrevented).toBe(false);
    expect(got).toEqual([]);
    d.detach(t as unknown as Window);
  });

  it('never auto-repeats Space, PageUp or PageDown (item 31)', () => {
    const got: Action[] = [];
    const d = new KeyboardDriver(DEFAULT_KEYMAP, (a) => got.push(a), { now: () => 0 });
    const t = new FakeTarget();
    d.attach(t as unknown as Window);
    keydown(t, 'Space');
    for (const code of ['Space', 'PageDown', 'PageUp']) {
      for (let i = 0; i < 30; i++) {
        const e = keydown(t, code, { repeat: true });
        expect(e.defaultPrevented).toBe(true); // a held Space must not scroll the page either
      }
    }
    expect(got).toEqual([{ id: 'next' }]);
    keydown(t, 'PageDown');
    expect(got).toHaveLength(2);
  });

  it('rate-limits held arrow keys to about four steps a second (item 31)', () => {
    const got: Action[] = [];
    let now = 1000;
    const d = new KeyboardDriver(DEFAULT_KEYMAP, (a) => got.push(a), { now: () => now });
    const t = new FakeTarget();
    d.attach(t as unknown as Window);
    keydown(t, 'ArrowRight');
    // Chrome repeats at ~30 Hz: a second of held key should step about four times, not thirty.
    for (let i = 0; i < 30; i++) {
      now += 33;
      keydown(t, 'ArrowRight', { repeat: true });
    }
    expect(got.filter((a) => a.id === 'next')).toHaveLength(4);
    // The first press after a release is never delayed.
    now += 10;
    keydown(t, 'ArrowLeft');
    expect(got.at(-1)!.id).toBe('prev');
  });
});

describe('matchMidi', () => {
  const maps: MidiMapping[] = [
    { id: 'n', kind: 'note', number: 60, threshold: 64, action: { id: 'next' } },
    { id: 'p', kind: 'note', number: 62, threshold: 1, channel: 2, action: { id: 'prev' } },
    { id: 'c', kind: 'cc', number: 64, threshold: 64, deviceName: 'FS-1', action: { id: 'go' } },
    { id: 's', kind: 'note', number: 36, threshold: 1, action: { id: 'goToSection', arg: 2 } },
  ];
  it('fires note-on at or above the velocity threshold', () => {
    const cc = new Map<string, number>();
    expect(matchMidi(maps, 'Any', new Uint8Array([0x90, 60, 100]), cc)).toEqual([{ id: 'next' }]);
    expect(matchMidi(maps, 'Any', new Uint8Array([0x90, 60, 64]), cc)).toEqual([{ id: 'next' }]);
    expect(matchMidi(maps, 'Any', new Uint8Array([0x90, 60, 63]), cc)).toEqual([]);
    expect(matchMidi(maps, 'Any', new Uint8Array([0x99, 36, 10]), cc)).toEqual([
      { id: 'goToSection', arg: 2 },
    ]);
  });
  it('ignores note-on with velocity 0 and note-off', () => {
    const cc = new Map<string, number>();
    expect(matchMidi(maps, 'Any', new Uint8Array([0x90, 60, 0]), cc)).toEqual([]);
    expect(matchMidi(maps, 'Any', new Uint8Array([0x80, 60, 100]), cc)).toEqual([]);
  });
  it('filters by channel (1-based) and device name', () => {
    const cc = new Map<string, number>();
    expect(matchMidi(maps, 'Any', new Uint8Array([0x90, 62, 90]), cc)).toEqual([]);
    expect(matchMidi(maps, 'Any', new Uint8Array([0x91, 62, 90]), cc)).toEqual([{ id: 'prev' }]);
    expect(matchMidi(maps, 'Other', new Uint8Array([0xb0, 64, 127]), cc)).toEqual([]);
  });
  it('edge-triggers CC on an upward threshold crossing', () => {
    const cc = new Map<string, number>();
    const send = (v: number) => matchMidi(maps, 'fs-1', new Uint8Array([0xb0, 64, v]), cc);
    expect(send(127)).toEqual([{ id: 'go' }]);
    expect(send(127)).toEqual([]);
    expect(send(100)).toEqual([]);
    expect(send(0)).toEqual([]);
    expect(send(30)).toEqual([]);
    expect(send(64)).toEqual([{ id: 'go' }]);
  });
  it('ignores system and short messages', () => {
    const cc = new Map<string, number>();
    expect(matchMidi(maps, 'Any', new Uint8Array([0xf8]), cc)).toEqual([]);
    expect(matchMidi(maps, 'Any', new Uint8Array([0xf0, 1, 2, 0xf7]), cc)).toEqual([]);
  });
});

describe('MIDI learn', () => {
  it('captures the next qualifying note and suppresses dispatch while learning', async () => {
    const fired: Action[] = [];
    const d = new MidiDriver((a) => fired.push(a));
    d.setMappings([{ id: 'n', kind: 'note', number: 60, threshold: 1, action: { id: 'next' } }]);
    const p = d.learn({ id: 'logo' }, 1000);
    d.handle('Pedal', new Uint8Array([0x90, 60, 0]));
    d.handle('Pedal', new Uint8Array([0x92, 61, 80]));
    const m = await p;
    expect(m).toMatchObject({
      deviceName: 'Pedal',
      kind: 'note',
      number: 61,
      channel: 3,
      action: { id: 'logo' },
    });
    expect(fired).toEqual([]);
    d.handle('Pedal', new Uint8Array([0x90, 60, 100]));
    expect(fired).toEqual([{ id: 'next' }]);
  });
  it('times out with null', async () => {
    const d = new MidiDriver(() => {});
    expect(await d.learn({ id: 'go' }, 10)).toBeNull();
  });
  it('learns CC only on an upward press', () => {
    const cc = new Map<string, number>();
    expect(learnFrom({ id: 'go' }, 'X', new Uint8Array([0xb0, 4, 10]), cc)).toBeNull();
    expect(learnFrom({ id: 'go' }, 'X', new Uint8Array([0xb0, 4, 127]), cc)).toMatchObject({
      kind: 'cc',
      number: 4,
      threshold: 64,
    });
  });
  it('learns Program Change', () => {
    const cc = new Map<string, number>();
    expect(learnFrom({ id: 'go' }, 'X', new Uint8Array([0xc0, 15]), cc)).toMatchObject({
      kind: 'programChange',
      number: 15,
      channel: 1,
    });
  });
});

describe('ProPresenter dynamic velocity and show-control features', () => {
  it('extracts velocity as action arg when paramSource is velocity', () => {
    const maps: MidiMapping[] = [
      {
        id: '1',
        kind: 'note',
        number: 20,
        threshold: 1,
        paramSource: 'velocity',
        action: { id: 'goToSlideItem' },
      },
      {
        id: '2',
        kind: 'note',
        number: 19,
        threshold: 1,
        paramSource: 'velocity',
        action: { id: 'goToItem' },
      },
    ];
    const cc = new Map<string, number>();
    // Note 20, vel 5 -> goToSlideItem 5
    expect(matchMidi(maps, 'Any', new Uint8Array([0x90, 20, 5]), cc)).toEqual([
      { id: 'goToSlideItem', arg: 5 },
    ]);
    // Note 19, vel 3 -> goToItem 3
    expect(matchMidi(maps, 'Any', new Uint8Array([0x90, 19, 3]), cc)).toEqual([{ id: 'goToItem', arg: 3 }]);
    // Note-off or vel 0 yields nothing
    expect(matchMidi(maps, 'Any', new Uint8Array([0x90, 20, 0]), cc)).toEqual([]);
  });

  it('counts sections and saved messages from 1 in a message, though their stored number counts from 0', () => {
    const map = (kind: MidiMapping['kind'], paramSource: MidiMapping['paramSource'], id: Action['id']) => [
      { id: 'm', kind, number: 21, threshold: 1, paramSource, action: { id } },
    ];
    const fire = (maps: MidiMapping[], bytes: number[]) =>
      matchMidi(maps, 'Any', new Uint8Array(bytes), new Map());
    expect(fire(map('note', 'velocity', 'goToSection'), [0x90, 21, 1])).toEqual([
      { id: 'goToSection', arg: 0 },
    ]);
    expect(fire(map('cc', 'ccValue', 'messagePreset'), [0xb0, 21, 3])).toEqual([
      { id: 'messagePreset', arg: 2 },
    ]);
    expect(fire(map('programChange', 'velocity', 'goToSection'), [0xc0, 21])).toEqual([
      { id: 'goToSection', arg: 21 },
    ]);
    // 0 names no section; an action without a number still fires.
    expect(fire(map('noteOff', 'velocity', 'goToSection'), [0x80, 21, 0])).toEqual([]);
    expect(fire(map('noteOff', 'velocity', 'next'), [0x80, 21, 0])).toEqual([{ id: 'next' }]);
  });

  it('handles Program Change matching', () => {
    const maps: MidiMapping[] = [
      { id: 'pc1', kind: 'programChange', number: 5, threshold: 0, action: { id: 'next' } },
      {
        id: 'pc2',
        kind: 'programChange',
        number: 11,
        threshold: 0,
        paramSource: 'velocity',
        action: { id: 'goToItem' },
      },
    ];
    const cc = new Map<string, number>();
    // Program change 5 on channel 1 -> 'next'
    expect(matchMidi(maps, 'Any', new Uint8Array([0xc0, 5]), cc)).toEqual([{ id: 'next' }]);
    // Param source dynamic: Program change 11 -> arg is program number + 1 (12)
    expect(matchMidi(maps, 'Any', new Uint8Array([0xc0, 11]), cc)).toEqual([{ id: 'goToItem', arg: 12 }]);
  });

  it('notifies onMessage monitor callback on handled MIDI message', () => {
    const fired: Action[] = [];
    const received: { kind: string; number: number; value: number }[] = [];
    const d = new MidiDriver((a) => fired.push(a));
    d.onMessage = (m) => received.push({ kind: m.kind, number: m.number, value: m.value });
    d.setMappings([{ id: 'n', kind: 'note', number: 60, threshold: 1, action: { id: 'next' } }]);
    d.handle('TestDev', new Uint8Array([0x90, 60, 100]));
    expect(received).toEqual([{ kind: 'noteOn', number: 60, value: 100 }]);
    expect(fired).toEqual([{ id: 'next' }]);
  });

  it('matches noteOff mappings for both 0x8n and 0x9n vel 0, and learns noteOff only when opted in', () => {
    const maps: MidiMapping[] = [
      { id: 'rel', kind: 'noteOff', number: 60, channel: 1, threshold: 0, action: { id: 'clearSlide' } },
    ];
    const cc = new Map<string, number>();
    expect(matchMidi(maps, 'QuickQ', new Uint8Array([0x80, 60, 0]), cc)).toEqual([{ id: 'clearSlide' }]);
    expect(matchMidi(maps, 'QuickQ', new Uint8Array([0x90, 60, 0]), cc)).toEqual([{ id: 'clearSlide' }]);
    expect(matchMidi(maps, 'QuickQ', new Uint8Array([0x90, 60, 100]), cc)).toEqual([]);

    expect(learnFrom({ id: 'clearSlide' }, 'QuickQ', new Uint8Array([0x80, 60, 0]), cc)).toBeNull();
    expect(
      learnFrom({ id: 'clearSlide' }, 'QuickQ', new Uint8Array([0x80, 60, 0]), cc, { acceptNoteOff: true }),
    ).toMatchObject({ kind: 'noteOff', number: 60, channel: 1, threshold: 0 });
  });

  it('routes to defaultOutput, emits structured activity events, and detects echo loops', () => {
    const events: {
      direction: string;
      status: string;
      device: string;
      quickq: string | null;
      loopWarning?: boolean;
      detail?: string;
    }[] = [];
    const sentA: number[][] = [];
    const sentB: number[][] = [];
    const d = new MidiDriver(() => {});
    d.onActivity = (ev) =>
      events.push({
        direction: ev.direction,
        status: ev.status,
        device: ev.device,
        quickq: ev.quickq,
        loopWarning: ev.loopWarning,
        detail: ev.detail,
      });

    // Disabled driver drops outgoing message with explicit reason
    expect(d.send({ type: 'noteOn', channel: 1, number: 72, value: 127 }, undefined, 'Test')).toBe(false);
    expect(events.at(-1)).toMatchObject({
      direction: 'out',
      status: 'dropped',
      quickq: 'QuickQ PB 1 · Go',
      detail: 'Test — MIDI is off',
    });

    // Inject fake Web MIDI access with two connected outputs
    const fakeAccess = {
      inputs: new Map(),
      outputs: new Map([
        ['a', { id: 'a', name: 'QuickQ USB-MIDI', state: 'connected', send: (b: number[]) => sentA.push(b) }],
        ['b', { id: 'b', name: 'Other Synth', state: 'connected', send: (b: number[]) => sentB.push(b) }],
      ]),
    };
    (d as unknown as { access: unknown }).access = fakeAccess;

    d.setDefaultOutput('QuickQ USB-MIDI');
    expect(d.send({ type: 'noteOn', channel: 1, number: 48, value: 5 }, undefined, 'Live: Song 1')).toBe(
      true,
    );
    expect(sentA).toEqual([new Uint8Array([0x90, 48, 5])]);
    expect(sentB).toEqual([]);
    expect(events.at(-1)).toMatchObject({
      direction: 'out',
      status: 'sent',
      device: 'QuickQ USB-MIDI',
      quickq: 'QuickQ PB 1 · Go to Cue 5',
    });

    // Same message arriving immediately triggers loopWarning
    d.handle('QuickQ USB-MIDI', new Uint8Array([0x90, 48, 5]));
    expect(events.at(-1)).toMatchObject({
      direction: 'in',
      status: 'unmatched',
      quickq: 'QuickQ PB 1 · Go to Cue 5',
      loopWarning: true,
    });

    // Disconnected target output reports dropped
    d.setDefaultOutput('Missing Adapter');
    expect(d.send({ type: 'noteOn', channel: 1, number: 72, value: 127 })).toBe(false);
    expect(events.at(-1)).toMatchObject({
      direction: 'out',
      status: 'dropped',
      device: 'Missing Adapter',
    });

    // A preset tells whether an output took every cue, a delayed one included
    const cue = { type: 'noteOn' as const, channel: 1, number: 48, value: 1 };
    d.setDefaultOutput(undefined);
    expect(d.sendCues([{ id: '1', ...cue }])).toBe(true);
    expect(
      d.sendCues([
        { id: '1', ...cue },
        { id: '2', ...cue, deviceName: 'Missing Adapter' },
      ]),
    ).toBe(false);
    expect(d.sendCues([{ id: '1', ...cue, deviceName: 'Missing Adapter', delayMs: 5000 }])).toBe(false);
    d.cancelPendingCues();
  });

  it('cancels pending delayed cues when cancelPendingCues is called', async () => {
    const sent: number[][] = [];
    const d = new MidiDriver(() => {});
    (d as unknown as { access: unknown }).access = {
      inputs: new Map(),
      outputs: new Map([
        ['a', { id: 'a', name: 'QuickQ', state: 'connected', send: (b: number[]) => sent.push(b) }],
      ]),
    };
    d.sendCues([{ id: '1', type: 'noteOn', channel: 1, number: 72, value: 127, delayMs: 30 }], 'Slide 1');
    d.cancelPendingCues();
    await new Promise((r) => setTimeout(r, 60));
    expect(sent).toEqual([]);
  });
});

describe('deck page names', () => {
  const pages = defaultDeckPages(15);
  it('renames the keys that lead to a page with it', () => {
    const own = [
      pages[0]!,
      { name: 'Audio', keys: { '0': { label: 'Page:audio' }, '1': { label: 'Page:next' } } },
    ];
    const next = renameDeckPage(own, 1, 'Sound');
    expect(next[1]).toEqual({
      name: 'Sound',
      keys: { '0': { label: 'Page:Sound' }, '1': { label: 'Page:next' } },
    });
    expect(next[0]).toEqual(pages[0]);
  });
  it('refuses a name no key could reach', () => {
    expect(deckPageNameProblem(pages, 0, 'Service')).toBeUndefined();
    expect(deckPageNameProblem(pages, 0, 'live')).toBeUndefined();
    for (const bad of [' ', 'Next', 'stage']) expect(deckPageNameProblem(pages, 0, bad)).toBeDefined();
  });
});

describe('defaultDeckPages', () => {
  for (const n of [6, 8, 15, 32]) {
    it(`fills ${n}-key decks with Live, Stage and Audio pages`, () => {
      const pages = defaultDeckPages(n);
      expect(pages.map((p) => p.name)).toEqual(['Live', 'Stage', 'Audio']);
      for (const p of pages) {
        const idx = Object.keys(p.keys).map(Number);
        expect(Math.max(...idx)).toBeLessThan(n);
        // Every page has a way to the next page.
        expect(Object.values(p.keys).some((k) => pageTarget(k) === 'next')).toBe(true);
      }
      const live = Object.values(pages[0]!.keys);
      expect(live.some((k) => k.action?.id === 'next')).toBe(true);
      expect(live.some((k) => k.action?.id === 'clearAll' || k.action?.id === 'go')).toBe(true);
    });
  }
  it('shows sections and the next three items on 15 and 32 key decks', () => {
    for (const n of [15, 32]) {
      const live = Object.values(defaultDeckPages(n)[0]!.keys);
      expect(live.filter((k) => k.dynamic === 'section').length).toBeGreaterThanOrEqual(4);
      expect(live.filter((k) => k.dynamic === 'nextItem').map((k) => k.dynamicIndex)).toEqual([0, 1, 2]);
    }
  });
  it('covers other sizes and none', () => {
    expect(defaultDeckPages(0)).toEqual([]);
    const p3 = defaultDeckPages(3);
    expect(Object.keys(p3[0]!.keys)).toEqual(['0', '1', '2']);
  });
});

const view: DeckView = {
  sections: [
    { short: 'V1', label: 'Verse 1', pos: 0 },
    { short: 'C', label: 'Chorus', pos: 1 },
  ],
  liveSectionPos: 1,
  nextItems: ['Amazing Grace', 'Offering'],
  black: false,
  logo: true,
  mediaPlaying: true,
  liveLabel: 'Chorus 1/2',
  connected: true,
  masterDb: -3,
};

describe('keyFace', () => {
  it('highlights the live section', () => {
    const v1 = keyFace({ dynamic: 'section', dynamicIndex: 0 }, view);
    const c = keyFace({ dynamic: 'section', dynamicIndex: 1 }, view);
    expect(v1).toMatchObject({ label: 'V1', sub: 'Verse 1' });
    expect(v1.ring).toBeUndefined();
    expect(c).toMatchObject({ label: 'C', fg: '#000000', ring: '#ffffff' });
    expect(keyFace({ dynamic: 'section', dynamicIndex: 5 }, view).label).toBe('');
  });
  it('shows upcoming items', () => {
    expect(keyFace({ dynamic: 'nextItem', dynamicIndex: 1 }, view)).toMatchObject({
      label: 'Offering',
      sub: 'Next 2',
    });
    expect(keyFace({ dynamic: 'nextItem', dynamicIndex: 2 }, view).label).toBe('');
  });
  it('reflects state on action keys', () => {
    expect(keyFace({ action: { id: 'mediaPlayPause' }, label: 'Play' }, view).label).toBe('Pause');
    expect(
      keyFace(
        { action: { id: 'mediaPlayPause' }, label: 'Play' },
        { ...view, mediaPlaying: false, slideSoundWaiting: true },
      ),
    ).toMatchObject({ label: 'Play', sub: 'sound' });
    expect(keyFace({ action: { id: 'mediaPlayPause' }, label: 'Play' }, view).sub).toBeUndefined();
    expect(keyFace({ action: { id: 'logo' }, label: 'Logo' }, view)).toMatchObject({
      sub: 'on',
      fg: '#000000',
    });
    expect(keyFace({ action: { id: 'go' }, label: 'GO' }, view).sub).toBe('Chorus 1/2');
    expect(keyFace({ action: { id: 'audioMasterUp' }, label: 'Vol +' }, view).sub).toBe('-3 dB');
    expect(
      keyFace({ action: { id: 'clearAll' }, label: 'Clear all' }, view, { confirming: true }).label,
    ).toBe('Again to clear');
    expect(keyFace({ action: { id: 'go' } }, { ...view, connected: false })).toMatchObject({
      dim: true,
      sub: 'offline',
    });
  });
  it('names a key without a label after its action, numbers counted from 1', () => {
    expect(keyFace({ action: { id: 'goToSection', arg: 0 } }, view).label).toBe('Section 1');
    expect(keyFace({ action: { id: 'goToSlide', arg: 2 } }, view).label).toBe('Slide 2');
    expect(keyFace({ action: { id: 'audioFadeOut' } }, view).label).toBe('Stop audio');
  });
  it('shows what the blank key does next, also on a page stored with the older label', () => {
    for (const label of [undefined, 'Clear slide', 'Blank slide'])
      expect(keyFace({ action: { id: 'clearSlide' }, label }, { ...view, blankText: true }).label).toBe(
        'Show slide',
      );
    expect(keyFace({ action: { id: 'clearSlide' }, label: 'Text' }, { ...view, blankText: true }).label).toBe(
      'Text',
    );
  });
  it('labels page keys with the destination', () => {
    const pages = defaultDeckPages(15);
    expect(keyFace({ label: 'Page:next' }, view, { pages, pageIndex: 0 }).label).toBe('Stage');
    expect(keyFace({ label: 'Page:next' }, view, { pages, pageIndex: 2 }).label).toBe('Live');
    expect(resolvePageTarget(pages, 0, 'Audio')).toBe(2);
    expect(resolvePageTarget(pages, 0, 'prev')).toBe(2);
  });
  it('changes face keys only when the look changes', () => {
    const k = { dynamic: 'section' as const, dynamicIndex: 0 };
    expect(faceKey(keyFace(k, view))).toBe(faceKey(keyFace(k, { ...view, nextItems: [] })));
    expect(faceKey(keyFace(k, view))).not.toBe(faceKey(keyFace(k, { ...view, liveSectionPos: 0 })));
  });
  it('describes the Plus strip', () => {
    expect(lcdText(view, 'Live')).toEqual({
      title: 'Chorus 1/2',
      sub: 'Live  ·  Master -3 dB  ·  Next: Amazing Grace',
    });
  });
});

describe('dialActions', () => {
  it('maps Plus dials to master gain, playlist scroll and slides', () => {
    expect(dialActions(0, 2)).toEqual([{ id: 'audioMasterUp' }, { id: 'audioMasterUp' }]);
    expect(dialActions(0, -1)).toEqual([{ id: 'audioMasterDown' }]);
    expect(dialActions(1, 1)).toEqual([{ id: 'nextItem' }]);
    expect(dialActions(1, -9)).toHaveLength(5);
    expect(dialActions(0, 'press')).toEqual([{ id: 'audioMute' }]);
    expect(dialActions(3, 1)).toBe('pageNext');
  });
});

describe('wrapText', () => {
  const measure = (s: string) => s.length * 10;
  it('wraps and ellipsises', () => {
    expect(wrapText(measure, 'Amazing Grace', 80, 2)).toEqual(['Amazing', 'Grace']);
    expect(wrapText(measure, 'one two three four', 80, 1)[0]!.endsWith('…')).toBe(true);
  });
});

describe('formatMidiAccessError', () => {
  it('distinguishes InvalidStateError platform init failure from NotAllowedError', () => {
    const platform = formatMidiAccessError(
      Object.assign(new Error('Platform dependent initialization failed.'), { name: 'InvalidStateError' }),
    );
    expect(platform.kind).toBe('platform');
    expect(platform.hint).toContain('relaunch the browser');

    const denied = formatMidiAccessError(
      Object.assign(new Error('Permission to use Web MIDI API was not granted.'), {
        name: 'NotAllowedError',
      }),
    );
    expect(denied.kind).toBe('denied');

    const unsupported = formatMidiAccessError(
      Object.assign(new Error('Not supported'), { name: 'NotSupportedError' }),
    );
    expect(unsupported.kind).toBe('unsupported');
  });
});
