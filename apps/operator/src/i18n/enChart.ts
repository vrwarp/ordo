/** The English strings of a song's chart (components/SongChart.tsx), loaded with it. */
export const enChart = {
  'chart.options': 'How the chords are shown',
  'chart.key': 'Key',
  'chart.capo': 'Capo',
  'chart.noCapo': 'None',
  'chart.capoAt': '{n}: read {key}',
  'chart.as': 'Chords as',
  'chart.letters': 'Letters',
  'chart.numbers': 'Numbers',
  'chart.words': 'Words only',
  'chart.noKey': 'This song has no key, so its chords stay as they are. Add the key in Song info.',
  'chart.guess': 'This song has no key, so its chords stay as they are. They look like {key}.',
  'chart.take': 'The key is {key}',
  'chart.wrote': 'This chart was written for capo {n}.',
  'chart.newKey': 'Key {key}',
  'chart.check': 'The words under this chord have changed. Check where it goes.',
  'chart.unknown': 'Not a chord ordo knows, so it stays the same in every key.',
  'chart.unknowns': 'Underlined: not a chord ordo knows. It stays the same in every key.',
  'chart.checks': {
    one: '{n} chord lost its word. It is marked: check where it goes.',
    other: '{n} chords lost their words. They are marked: check where they go.',
  },
} as const;
