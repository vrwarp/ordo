import { lyricSlide, type Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { songWords } from '../src/lib/songWords.ts';
import type { Theme } from '../src/lib/themes.ts';
import { themesOf } from '../src/lib/themeWords.ts';

/*
 * What a song sings of, for the finder (design/32 "Finding one"): songs in the public domain, a verse or the lines that
 * decide it. The lists were tried on a hundred of them before.
 */
describe('the themes of a song', () => {
  it.each<[Theme, string]>([
    [
      'water',
      'When peace, like a river, attendeth my way,\nWhen sorrows like sea billows roll;\nIt is well with my soul.',
    ],
    [
      'water',
      'Eternal Father, strong to save,\nWhose arm hath bound the restless wave,\nFor those in peril on the sea!',
    ],
    ['cross', 'On a hill far away stood an old rugged cross,\nThe emblem of suffering and shame'],
    [
      'cross',
      'O precious is the flow\nThat makes me white as snow;\nNothing but the blood of Jesus.\nWere you there when they crucified my Lord?',
    ],
    [
      'church',
      'A mighty fortress is our God,\nA bulwark never failing;\nOur helper He, amid the flood\nOf mortal ills prevailing.',
    ],
    [
      'growing',
      'Sowing in the morning, sowing seeds of kindness,\nWaiting for the harvest, and the time of reaping',
    ],
    [
      'night',
      'We three kings of Orient are,\nField and fountain, moor and mountain,\nFollowing yonder star.\nO star of wonder, star of night',
    ],
    ['light', 'Thou burning sun with golden beam,\nThou silver moon with softer gleam!'],
    ['fire', 'The Spirit of God like a fire is burning!\nThe latter-day glory begins to come forth'],
    ['wind', 'Breathe on me, Breath of God,\nFill me with life anew,\nBreathe on me, Breath of God'],
    ['land', 'On Christ, the solid Rock, I stand;\nAll other ground is sinking sand'],
    ['quiet', 'Softly and tenderly Jesus is calling,\nYe who are weary, come home'],
  ])('is about %s', (theme, text) => {
    expect(themesOf(text)[0]).toBe(theme);
  });

  it('are none for a text without a word of any', () => {
    const text = 'Immortal, invisible, God only wise,\nIn light inaccessible hid from our eyes';
    expect(themesOf(text)).toEqual(['light']);
    for (const none of ['', 'Jesus loves me! this I know,\nFor the Bible tells me so', 'Herr, deine Liebe'])
      expect(themesOf(none)).toEqual([]);
  });

  it.each<[string, Theme[]]>([
    ['It is well, it is well with my soul', []],
    ['There springs up a well of living water', ['water']],
    ['My yoke is easy and my burden is light', []],
    ['When I cross over, we will cross that bridge', []],
    ['The cross, the emblem of suffering', ['cross']],
    ['Be still, my soul', ['quiet']],
    ['He is still the same', []],
    ['He leads me beside the still waters', ['water', 'quiet']],
    ['He never leaves me', []],
    ['The leaves of the tree', ['growing']],
    ['He bore our sins on a tree', ['cross']],
    ['A season to reason, a searcher, a lightly held crosswalk', []],
    ['Father, Son, and Holy Ghost', []],
    ['Come, Holy Spirit', ['wind']],
    ['Day and night I will sing', []],
  ])('reads whole words, and what stands beside them: %s', (text, themes) => {
    expect(themesOf(text)).toEqual(themes);
  });

  it('needs more in a long song than in a verse', () => {
    const verse = 'Lead, kindly Light, amid the bright and shining day';
    expect(themesOf(verse)).toEqual(['light']);
    expect(themesOf(`${verse}\n${'and we will sing to him for all that he has done '.repeat(120)}`)).toEqual(
      [],
    );
  });

  it('knows the word somebody types', () => {
    expect(['river', 'Oceans', 'stormy', 'candles', 'harvest', 'watery'].map((w) => themesOf(w)[0])).toEqual([
      'water',
      'water',
      'wind',
      'fire',
      'growing',
      'water',
    ]);
    expect(themesOf('blue')).toEqual([]);
  });
});

const deck = (kind: Presentation['kind'], title: string, ...verses: string[]) =>
  ({
    id: 'song',
    title,
    kind,
    sections: verses.map((v, i) => ({
      id: `${i}`,
      label: `Verse ${i + 1}`,
      short: `${i + 1}`,
      slides: [lyricSlide(v)],
    })),
  }) as unknown as Presentation;

describe('the song a background is looked for', () => {
  it('is its words, its first lines and its two best themes', () => {
    expect(
      songWords(
        deck(
          'song',
          'It is well with my soul',
          'When peace, like a river,\nattendeth my way,\nwhen sorrows like sea billows roll',
          'My sin, not in part but the whole,\nIs nailed to the cross, and I bear it no more',
        ),
      ),
    ).toMatchObject({
      id: 'song',
      lines: ['When peace, like a river,', 'attendeth my way,'],
      sung: ['water', 'cross'],
      read: { pictures: ['a river', 'the waves'] },
      verses: [
        'When peace, like a river, attendeth my way, when sorrows like sea billows roll',
        'My sin, not in part but the whole, Is nailed to the cross, and I bear it no more',
      ],
    });
  });

  it('is one line if two are too long, and the title if there are no words yet', () => {
    const long = 'My hope is built on nothing less than Jesus’ blood';
    expect(
      songWords(deck('song', 'Solid Rock', `${long}\nand righteousness; I dare not trust`))?.lines,
    ).toEqual([long]);
    expect(songWords(deck('song', 'New song'))).toMatchObject({
      id: 'song',
      lines: ['New song'],
      sung: [],
      verses: [],
    });
  });

  it('has each verse once, and a long one in pieces that the model reads to the end', () => {
    const verse = 'Holy, holy, holy! Lord God Almighty!';
    const long = 'one two three four five six seven eight nine ten '.repeat(20);
    const { verses } = songWords(deck('song', 'Holy', verse, long, verse))!;
    expect(verses[0]).toBe(verse);
    expect(verses.slice(1).map((v) => v.split(' ').length)).toEqual([85, 85, 30]);
  });

  it('is only a song: a sermon has something of every theme', () => {
    expect(songWords(deck('slides', 'By the river', 'River'))).toBeUndefined();
    expect(songWords(undefined)).toBeUndefined();
  });
});
