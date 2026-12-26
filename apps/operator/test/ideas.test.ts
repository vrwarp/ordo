import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { motionScene } from '@ordo/renderer/motion/spec.ts';
import { describe, expect, it } from 'vitest';
import { sameWords, textsOf } from '../src/lib/ideaAbout.ts';
import {
  chooseIdeas,
  IDEAS,
  ideaOf,
  isAbout,
  NO_SONG,
  readSong,
  showing,
  version,
} from '../src/lib/ideas.ts';
import { isKnown } from '../src/lib/mixer.ts';
import { THEMES } from '../src/lib/themes.ts';

/* The ideas of the finder (lib/ideas.ts, design/32 "Finding one"): what they draw, and which a song gets. */

const numbers = (seed: number) => () => {
  seed = (Math.imul(seed ^ (seed >>> 13), 1597334677) + 12345) >>> 0;
  return seed / 2 ** 32;
};

describe('the ideas', () => {
  it('have each a name of its own, and enough of them every subject', () => {
    expect(new Set(IDEAS.map((i) => i.name)).size).toBe(IDEAS.length);
    for (const theme of THEMES)
      expect(IDEAS.filter((i) => isAbout(i, theme)).length, theme).toBeGreaterThanOrEqual(6);
  });

  it('draw in every version, and a version knows its idea', () => {
    const luck = numbers(3);
    for (const idea of IDEAS)
      for (let i = 0; i < 30; i++) {
        const spec = version(idea, idea.feels[i % idea.feels.length]!, luck);
        // `isKnown` is what lets a search be read again after a reload.
        expect(isKnown(spec) && motionScene(spec) !== undefined, `${idea.name} ${JSON.stringify(spec)}`).toBe(
          true,
        );
        expect(ideaOf(spec)?.name).toBe(idea.name);
      }
  });

  it('come five different ones for a song, at most three of one subject', () => {
    const songs = [NO_SONG, readSong('Cross', 'the cross the blood Calvary the tree'), readSong('', 'river')];
    for (const read of songs)
      for (let seed = 1; seed < 40; seed++) {
        const five = chooseIdeas({ read, first: true }, 5, numbers(seed)).map((x) => x.idea);
        expect(new Set(five).size).toBe(5);
        for (const { kind } of five) expect(five.filter((i) => i.kind === kind).length).toBeLessThan(4);
      }
  });

  it('show what the song names', () => {
    const read = readSong('It is well', 'When peace, like a river, attendeth my way');
    expect(read.pictures).toEqual(['a river']);
    for (let seed = 1; seed < 30; seed++) {
      const five = chooseIdeas({ read, first: true }, 5, numbers(seed)).map((x) => x.idea);
      expect(five.some((i) => showing('a river').includes(i))).toBe(true);
    }
  });
});

describe('what the ideas mean', () => {
  // Made by tools/idea-vectors.ts; to be made again when an idea or its description changes.
  const file = readFileSync(new URL('../src/lib/ideaVectors.bin', import.meta.url));
  const { embed } = createRequire(import.meta.url)('@ternlight/base') as { embed(t: string): Float32Array };
  const near = (at: number, q: Float32Array) => {
    let sum = 0;
    let own = 0;
    for (let i = 0; i < q.length; i++) {
      sum += file.readInt8(at + i) * q[i]!;
      own += file.readInt8(at + i) ** 2;
    }
    return sum / Math.sqrt(own);
  };

  it('is in the file as it is described', () => {
    expect(file.readUInt16LE(0)).toBe(IDEAS.length);
    let at = 2 + IDEAS.length * 5;
    for (const [i, idea] of IDEAS.entries()) {
      const texts = textsOf(idea.name);
      expect(file.readUInt8(2 + i), idea.name).toBe(texts.length);
      // The whole description, and so every word of it.
      expect(near(at + 384, embed(texts[1]!.toLowerCase())), idea.name).toBeGreaterThan(0.999);
      at += 384 * texts.length;
    }
    expect(at).toBe(file.length);
  });

  it('is found by the same words where there is no model', () => {
    const best = (q: string) => {
      const same = sameWords(q);
      return IDEAS[same.indexOf(Math.max(...same))]!.name;
    };
    expect(['a lighthouse', 'anchor'].map(best)).toEqual(['Lighthouse', 'Anchor']);
    expect(Math.max(...sameWords('qwertz'))).toBe(0);
  });
});
