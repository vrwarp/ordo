/**
 * Playlists made from a template or a Planning Center plan: the presentation, cue or header put in a slot
 * ("Worship Song #1") is the slot's `linked_data`, not the item itself.
 */
import { describe, expect, it } from 'vitest';
import { importPro7 } from './index.ts';
import { pro7Type } from './proto.ts';

const uuid = (string: string) => ({ string });

function encode(type: string, obj: Record<string, unknown>): Uint8Array {
  const T = pro7Type(type);
  return T.encode(T.fromObject(obj)).finish();
}
const pres = (name: string) =>
  encode('rv.data.Presentation', {
    uuid: uuid(`P-${name}`),
    name,
    cues: [{ uuid: uuid(`C-${name}`), isEnabled: true }],
    cueGroups: [{ group: { uuid: uuid(`G-${name}`), name: 'Verse' }, cueIdentifiers: [uuid(`C-${name}`)] }],
    arrangements: [{ uuid: uuid(`A-${name}`), name: 'Short', groupIdentifiers: [uuid(`G-${name}`)] }],
  });
const link = (name: string, extra: Record<string, unknown> = {}) => ({
  uuid: uuid(`L-${name}`),
  name,
  presentation: {
    documentPath: { absoluteString: `C:\\Users\\x\\Libraries\\Songs\\${name}.pro` },
    ...extra,
  },
});
function run(items: Record<string, unknown>[]) {
  const data = encode('rv.data.PlaylistDocument', {
    type: 'TYPE_PRESENTATION',
    rootNode: {
      type: 'TYPE_ROOT',
      playlists: { playlists: [{ uuid: uuid('PL'), name: 'Sunday', items: { items } }] },
    },
  });
  const r = importPro7(
    new Map([
      ['Behold.pro', pres('Behold')],
      ['Yes I Will.pro', pres('Yes I Will')],
      ['data', data],
    ]),
    { keep: true, headers: true },
  );
  const title = new Map(r.presentations.map((p) => [p.id, p.title]));
  const raw = r.playlists[0]!.items;
  return {
    r,
    raw,
    items: raw.map((i) =>
      i.kind === 'presentation' ? title.get(i.presentationId) : i.kind === 'header' ? `# ${i.title}` : i.kind,
    ),
    msgs: r.log.map((l) => l.message),
  };
}

describe('ProPresenter playlist slots', () => {
  it('imports what is linked in placeholders, in order with the other items', () => {
    const { items, msgs } = run([
      { name: 'Worship', header: {} },
      { name: 'Worship Song #1', placeholder: { linkedData: link('Behold') } },
      link('Yes I Will'),
      { name: 'Worship Song #2', placeholder: { linkedData: link('Behold') } },
      { name: 'Slot', placeholder: { linkedData: { name: 'Post Service', header: {} } } },
    ]);
    expect(items).toEqual(['# Worship', 'Behold', 'Yes I Will', 'Behold', '# Post Service']);
    expect(msgs.join('\n')).not.toMatch(/skipped placeholders/);
  });

  it('imports what is linked in Planning Center items, a placeholder inside one too', () => {
    const { items } = run([
      { name: 'Song', planningCenter: { item: { name: 'Song' }, linkedData: link('Behold') } },
      {
        name: 'Song 2',
        planningCenter: { linkedData: { name: 'Slot', placeholder: { linkedData: link('Yes I Will') } } },
      },
    ]);
    expect(items).toEqual(['Behold', 'Yes I Will']);
  });

  it('keeps the arrangement chosen in the slot', () => {
    const { r, raw } = run([
      { name: 'Slot', placeholder: { linkedData: link('Behold', { arrangement: uuid('A-Behold') }) } },
    ]);
    const behold = r.presentations.find((p) => p.title === 'Behold')!;
    expect(behold.arrangements).toHaveLength(1);
    expect(raw[0]).toMatchObject({ kind: 'presentation', arrangementId: behold.arrangements[0]!.id });
  });

  it('skips and counts empty slots, and skips a hidden slot', () => {
    const { items, msgs } = run([
      { name: 'Empty', placeholder: {} },
      { name: 'Empty link', placeholder: { linkedData: { name: 'nothing' } } },
      { name: 'Plan item', planningCenter: { item: { name: 'Prayer' } } },
      { name: 'Hidden', isHidden: true, placeholder: { linkedData: link('Behold') } },
    ]);
    expect(items).toEqual([]);
    expect(msgs).toContain('playlist "Sunday": skipped placeholders (2)');
    expect(msgs).toContain('playlist "Sunday": skipped Planning Center items (1)');
    expect(msgs).toContain('playlist "Sunday": skipped hidden items (1)');
  });
});
