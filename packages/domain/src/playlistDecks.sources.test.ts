import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * A playlist's decks are found with `decksOf`, `mapDecks` or `deckIdsOf` (design/37 §7): code that asks each item
 * whether it is a deck passes silently over the decks in loops. Whoever goes through the items of a playlist and asks
 * it anyway is named here, with why that is right.
 */
const ALLOWED: Record<string, string> = {
  'packages/domain/src/playlistDecks.ts': 'the helpers themselves',
  'packages/domain/src/loopUpgrade.ts':
    'turns decks of the old kind into loops, so it wants the items that are decks',
  'packages/domain/src/playlistMerge.ts': 'looks for items that were decks and are loops now',
  // A loop has no songs in it: what the band plays are items of their own.
  'packages/domain/src/band.ts': 'wants the songs',
  'apps/operator/src/state/playlistOutbox.ts': 'wants the songs',
  'packages/domain/src/bandDocs.ts': 'wants the songs',
  'packages/domain/src/bandLive.ts': 'wants the songs',
  'packages/live-state/src/items.ts': 'the key and note of a song (`item.band`)',
  'apps/band/src/sheets.tsx': 'wants the songs',
  'apps/band/src/store.ts': 'wants the songs',
  'apps/hub/src/bandlive.ts': 'wants the songs',
  'apps/hub/src/routes-band.ts': 'wants the songs',
  'apps/operator/src/lib/bandPlan.ts': 'wants the songs',
  'apps/operator/src/services/band.ts': 'wants the songs',
  'apps/operator/src/views/band/BandCard.tsx': 'wants the songs',
  'apps/operator/src/views/live/BandStrip.tsx': 'wants the songs',
  'apps/operator/src/views/band/TakeOver.tsx': 'wants the songs',
  'packages/local-hub/src/band.ts': 'wants the songs',
  'apps/hub/src/pro7Config.ts': 'a playlist as it is imported, before its loops are made',
  'apps/hub/src/pro7Sections.ts': 'a playlist as it is imported, before its loops are made',
  'apps/operator/src/state/unsaved.ts': 'goes through unsaved changes, not a playlist',
  'apps/hub/src/places.ts': 'goes through decks and folders of the library, not a playlist',
  'apps/hub/src/trash.ts': 'goes through what is in the trash, not a playlist',
};

const ROOT = join(import.meta.dirname, '../../..');
/** Lines that go through items, and ask in the same or the next two lines whether each is a deck. */
const EACH = /\bitems\b[^\n]*(?:\.(?:some|filter|find|flatMap|map|forEach|findIndex)\(|\bof\b)/;
const LOOPS = /for \((?:const|let) \w+ of [^\n]*\bitems\b/;
const DECK = /\.kind (?:===|!==) 'presentation'/;

function* sources(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(e.name) && !/\.test[.-]/.test(e.name) && path.includes('/src/')) yield path;
  }
}

describe('design/37 §7: nobody passes over the decks in loops', () => {
  it('the decks of a playlist are found with decksOf, mapDecks or deckIdsOf', () => {
    const found: string[] = [];
    for (const top of ['packages', 'apps'])
      for (const path of sources(join(ROOT, top))) {
        const name = relative(ROOT, path);
        if (name in ALLOWED) continue;
        const lines = readFileSync(path, 'utf8').split('\n');
        lines.forEach((line, i) => {
          if (!EACH.test(line) && !LOOPS.test(line)) return;
          const near = lines.slice(i, i + 3).join('\n');
          if (DECK.test(near) && !/unsaved|\.entry\.kind/i.test(near))
            found.push(`${name}:${i + 1}: ${line.trim()}`);
        });
      }
    expect(found).toEqual([]);
  });
});
