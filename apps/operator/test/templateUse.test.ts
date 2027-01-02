import type { Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { tilesOf } from '../src/decks/NewDeckStrip.tsx';
import { starterToSee } from '../src/decks/starters.ts';
import { byLastUsed, lastUsed } from '../src/decks/templateUse.ts';
import { readNotes } from '../src/decks/untouched.ts';

const deck = (id: string, o: Partial<Presentation> = {}): Presentation => ({
  ...starterToSee('sermon'),
  id,
  title: id,
  ...o,
});
const from = (id: string, template: string, createdAt: string) =>
  deck(id, { createdAt, meta: { tags: [], fromTemplate: { id: template, rev: 1 } } });

describe('the order of templates', () => {
  it('puts the last used first and leaves the others as they were', () => {
    const used = new Map([
      ['c', '2027-01-01'],
      ['d', '2027-01-02'],
    ]);
    expect(byLastUsed(['a', 'b', 'c', 'd'], used, (x) => x)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('knows a use from the decks made, and with accounts only from one’s own', () => {
    const presentations = [from('1', 'romans', '2027-01-01'), from('2', 'youth', '2027-01-03')];
    expect([...lastUsed({ presentations }, { romans: '2027-01-02' })]).toEqual([
      ['romans', '2027-01-02'],
      ['youth', '2027-01-03'],
    ]);
    const access = {
      presentations: { '1': { can: 'own', mine: true }, '2': { can: 'edit' } },
      folders: {},
      media: {},
    } as unknown as Parameters<typeof lastUsed>[0]['access'];
    expect([...lastUsed({ presentations, access }, {}).keys()]).toEqual(['romans']);
  });

  it('offers three of the church’s first, then ordo’s starts, then the rest, until some are used', () => {
    const church = ['a', 'b', 'c', 'd'].map((id) => deck(id));
    const ids = (used: [string, string][]) => tilesOf(church, new Map(used)).map((t) => t.id);
    expect(ids([]).slice(0, 4)).toEqual(['a', 'b', 'c', 'starter-sermon']);
    expect(ids([])).toHaveLength(4 + 6 + 10);
    expect(
      ids([
        ['ordo-evergreen', '2027-01-01'],
        ['d', '2027-01-02'],
      ]).slice(0, 3),
    ).toEqual(['d', 'ordo-evergreen', 'a']);
  });
});

it('forgets a started deck after a month, and what is not a note', () => {
  const now = Date.parse('2027-02-15');
  expect(readNotes(JSON.stringify({ a: now - 1000, b: now - 40 * 86_400_000, c: 'x' }), now)).toEqual({
    a: now - 1000,
  });
  expect(readNotes('not json', now)).toEqual({});
});
