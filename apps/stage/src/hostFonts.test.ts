import { describe, expect, it } from 'vitest';
import { HostFonts } from './hostFonts.ts';
import type { FontPayload } from './protocol.ts';

/** The stage page's document faces: a font match is known by its own id and can be taken out again. */
function setup() {
  const set = new Set<unknown>();
  const acks: unknown[][] = [];
  const made: { family: string; descriptors: FontFaceDescriptors }[] = [];
  let changes = 0;
  let gate: Promise<void> | undefined;
  let bad = false;
  const fonts = new HostFonts({
    set: { add: (f) => set.add(f), delete: (f) => set.delete(f) },
    face: (family, _data, descriptors) => {
      made.push({ family, descriptors });
      return {
        family,
        load: async () => {
          await gate;
          if (bad) throw new Error('bad file');
        },
      } as unknown as FontFace;
    },
    ack: (...a) => acks.push(a),
    changed: () => changes++,
  });
  return {
    fonts,
    acks,
    made,
    drawn: () => [...set].map((f) => (f as FontFace).family),
    changes: () => changes,
    hold: (p: Promise<void> | undefined) => (gate = p),
    fail: (b: boolean) => (bad = b),
  };
}
const face = (family: string, hash: string, extra: Partial<FontPayload> = {}): FontPayload => ({
  hash,
  family,
  weight: 400,
  style: 'normal',
  data: new ArrayBuffer(1),
  ...extra,
});

describe('HostFonts', () => {
  it('an ordinary face is known by its hash, added once, with today’s descriptors', async () => {
    const t = setup();
    await t.fonts.add(face('Inter', 'inter'));
    await t.fonts.add(face('Inter', 'inter'));
    expect(t.drawn()).toEqual(['Inter']);
    expect(t.made).toEqual([{ family: 'Inter', descriptors: { weight: '400', style: 'normal' } }]);
    expect(t.acks).toEqual([
      ['inter', true],
      ['inter', true],
    ]);
    expect(t.fonts.ids()).toEqual(['inter']);
    expect(t.changes()).toBe(1);
  });

  it('two families on one file are two faces; dropping one leaves the other', async () => {
    const t = setup();
    await t.fonts.add(face('Avenir', 'geom', { id: 'a', unicodeRange: 'U+0-FF' }));
    await t.fonts.add(face('Avenir Next', 'geom', { id: 'b' }));
    expect(t.drawn()).toEqual(['Avenir', 'Avenir Next']);
    expect(t.made[0]!.descriptors.unicodeRange).toBe('U+0-FF');
    t.fonts.drop(['a', 'never-there']);
    expect(t.drawn()).toEqual(['Avenir Next']);
    expect(t.fonts.ids()).toEqual(['b']);
    expect(t.changes()).toBe(3);
    // Added again after it was dropped.
    await t.fonts.add(face('Avenir', 'geom', { id: 'a' }));
    expect(t.drawn()).toEqual(['Avenir Next', 'Avenir']);
  });

  it('a face dropped while it loads is never added', async () => {
    const t = setup();
    let open!: () => void;
    t.hold(new Promise<void>((r) => (open = r)));
    const p = t.fonts.add(face('Avenir', 'geom', { id: 'a' }));
    t.fonts.drop(['a']);
    open();
    await p;
    expect(t.drawn()).toEqual([]);
    expect(t.acks).toEqual([]);
  });

  it('a face that does not load is reported once', async () => {
    const t = setup();
    t.fail(true);
    await t.fonts.add(face('Inter', 'inter'));
    expect(t.acks).toEqual([['inter', false, 'font Inter: bad file']]);
    expect(t.fonts.takeErrors()).toEqual(['font Inter: bad file']);
    expect(t.fonts.takeErrors()).toEqual([]);
  });
});
