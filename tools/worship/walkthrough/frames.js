// One picture for every step and every failure of docs/prd/15. shot(...) is ordo's demo, photographed by
// e2e/worship.spec.ts; everything else is drawn (screens.js). BASE is what a journey shows when an item has nothing of
// its own: then the words in quotation marks in the failure's "how it shows" stand over it.
const well = (o, over) => chart({ s: 'well', k: 'B', at: 2, on: 2, from: 1, n: 4, ...o }, over);
const leah = (o, over) => well({ capo: 4, ...o }, over);
const twoSame = (o, over) =>
  list(
    {
      t: 'Search: it is well',
      sub: '3 versions',
      rows: [
        ['It Is Well', 'Chart · last played Nov 22', chip('D'), 'hi'],
        ['It Is Well (choir)', 'No chart · last played in 2025', chip('C')],
        ['It Is Well, short', 'PDF · never played', chip('B♭')],
      ],
      ...o,
    },
    over,
  );
const report = (o, over) =>
  list(
    {
      t: 'Songs played, Oct 1 to Dec 31',
      sub: 'It reaches back to January 3, 2026',
      rows: [
        ['A New Song', 'No CCLI number', '2 times', 'bad'],
        ['Amazing Grace', 'John Newton · 22025', '6 times · streamed'],
        ['It Is Well', 'Horatio Spafford · 25376', '4 times · printed'],
        ['Holy, Holy, Holy', 'Reginald Heber · 1156', '3 times · streamed'],
      ],
      ...o,
    },
    over,
  );
const learned = (o, over) =>
  list(
    {
      t: 'What was different on Sunday',
      sub: 'Keep it for the song, or let it go',
      rows: [
        ['Wrong chord, It Is Well, verse 2', 'Marked by Sam', btn('Correct it', 'go') + btn('Let go')],
        ['Played in A, planned in B', 'It Is Well', btn('Keep', 'go') + btn('Let go')],
        ['Two notes for everyone', 'Come, Thou Fount', btn('Keep', 'go') + btn('Let go')],
        ['The chorus twice', 'It Is Well · probably for the day', btn('Keep') + btn('Let go', 'go')],
      ],
      ...o,
    },
    over,
  );
const who = (o, over) =>
  list(
    {
      t: 'Who has it',
      sub: 'Devices that opened this set. Not when, and not how long',
      rows: [
        ['Leah, guitar', 'Tuesday’s set', chip('1 change behind', 'bad'), 'bad'],
        ['Sam, keys', '8:52', chip('Ready', 'ok')],
        ['Ivy, bass', '8:55', chip('Ready', 'ok')],
        ['Jo, vocals', '7:40', chip('Ready', 'ok')],
        ['Dan, drums', '8:58', chip('Ready', 'ok')],
      ],
      ...o,
    },
    over,
  );
const checks = (o, over) =>
  list(
    {
      t: 'Am I ready?',
      sub: 'Sunday, January 3 · 10:00',
      top: '<div class="ans ok">Ready</div>',
      rows: [
        ['Charts, PDFs and fonts', '5 songs', '✓'],
        ['Newest version', '8:58', '✓'],
        ['Signed in', 'until March 14', '✓'],
        ['Goes on without the hub', 'Paired with the booth and the spare', '✓'],
        ['From the Home Screen, and the screen stays on', '', '✓'],
        ['Press your pedal', '', chip('It works', 'ok')],
        ['Battery, Do Not Disturb, orientation lock', 'ordo cannot see these. Tick them yourself', '☐ ☐ ☐'],
      ],
      ...o,
    },
    over,
  );
const access = (o, over) =>
  list(
    {
      t: 'People',
      sub: 'Who has access',
      rows: [
        ['Grace', 'Booth: prepare', '2 devices'],
        ['Sam', 'Booth: view', '1 device'],
        ['Jo', 'Booth: view', chip('Not seen since Sunday', 'bad')],
      ],
      ...o,
    },
    over,
  );
const edit = (o, over) =>
  chart(
    {
      s: 'well',
      k: 'D',
      f: 'none',
      from: 1,
      n: 3,
      says: 'Editing the chart',
      ...o,
    },
    over,
  );
const homescreen = (k = '') => bare('<i class="app">ordo</i>', '', `home ${k}`);
const practice = (o, over) => chart({ s: 'grace', k: 'G', f: 'none', ...o }, over);

const BASE = {
  W1: () => plan(),
  W2: () => shot('W2.2', 'A song pasted into the demo'),
  W3: () => edit(),
  W36: () => pdf(),
  W4: () => plan({ m: { 4: ['Was D'] } }),
  W5: () => plan(),
  W6: () => plan(),
  W7: () => set(),
  W8: () => leah(),
  W9: () => set(),
  W10: () => set({ t: 'Guest for Sunday, January 3', sub: 'Until this evening · bass' }),
  W11: () => practice(),
  W12: () => practice(),
  W13: () => set({ st: 'Copy from Friday', tone: 'ok' }),
  W14: () => leah({ f: 'grace' }),
  W15: () => leah({ k: 'A', capo: 2 }),
  W16: () => well(),
  W17: () => well({ f: 'none' }),
  W18: () => booth({ mode: 'reh' }),
  W19: () => checks(),
  W20: () => who(),
  W21: () => booth(),
  W22: () => set({ m: { 4: ['Now in A'] } }),
  W23: () => set(),
  W24: () => leah(),
  W25: () => well(),
  W26: () => leah({ s: 'grace', f: 'off', at: -1, on: -1, from: 0 }),
  W27: () => well({ at: 4, on: 4, from: 3 }),
  W28: () => chart({ s: 'grace', k: 'G', at: 0, on: 0 }),
  W29: () => leah(),
  W30: () => leah({ f: 'off' }),
  W31: () => set({ t: 'Second service', sub: '11:30 · 4 songs' }),
  W32: () => leah(),
  W33: () => learned(),
  W34: () => report(),
  W35: () => access(),
};

const F = {
  // ---- Choose the songs
  'W1.1': () => shot('W1.1', 'The demo: last week’s plan copied, with the date at its top'),
  'W1.2': () => shot('W1.2', 'The demo: a song found by a word of its title'),
  'W1.3': () => shot('W1.3', 'The demo: Amazing Grace moved up'),
  'W1.4': () =>
    plan({
      foot: '<h4 class="sub">Maybe: the band does not see these</h4><ul><li><div><strong>Abide with Me</strong><small>72 · 4/4</small></div><span><b class="k">D</b></span></li><li><div><strong>Blessed Assurance</strong><small>84 · 9/8</small></div><span><b class="k">C</b></span></li></ul>',
      songs: SET.slice(0, 4),
    }),
  'W1.a': () => twoSame(),
  'W1.b': () =>
    list({
      t: 'Search: grace',
      rows: [
        ['Amazing Grace', 'Played last Sunday', chip('G'), 'hi'],
        ['Grace Greater than Our Sin', 'Not played since May', chip('A')],
      ],
    }),
  'W1.c': () =>
    list({
      t: 'Search: grace',
      rows: [['Amazing Grace', 'Played on November 8. Planned last week, and skipped', chip('G'), 'hi']],
    }),
  'W1.d': () => plan({ m: { 3: ['No chart', 'bad'] } }),
  'W1.e': () =>
    plan({ t: 'Sunday, January 10' }, say('Moved in January 10. This Sunday is January 3.', ['Undo'])),
  'W1.f': () =>
    plan({ saved: 'Not saved yet' }, say('No connection. Go on, it is saved when the connection is back.')),
  'W2.1': () => shot('W2.2', 'The demo: the text of a chart, pasted'),
  'W2.2': () => shot('W2.2', 'The demo: chords, sections and slides before anything is saved'),
  'W2.3': () =>
    edit(
      { from: 0 },
      say('Bm became Bm7 in verse 1. Slides and chart come from the same words.', ['Save the song'], 'ok'),
    ),
  'W2.4': () =>
    list({
      t: 'It Is Well',
      sub: 'Charts of this song',
      rows: [
        ['Chord chart', 'From SongSelect · any key', chip('D')],
        ['PDF for piano', '2 pages · shown as it is', chip('B'), 'hi'],
      ],
      foot: say('PDF attached, in B.', ['Mark the sections'], 'ok'),
    }),
  'W2.a': () =>
    twoSame(
      { t: 'You have this song' },
      ask('You have “It Is Well”', '<p>The file has chords. Yours has none.</p>', [
        'Add the chart to it',
        'Keep both',
        'Stop',
      ]),
    ),
  'W2.b': () =>
    twoSame(
      { t: 'You have this song' },
      ask('The same CCLI number: 25376', '<p>You have it as “When Peace, Like a River”.</p>', [
        'Add the chart to it',
        'Keep both',
        'Stop',
      ]),
    ),
  'W2.c': () => shot('W2.c', 'The demo: “Words only”, before it is saved'),
  'W2.d': () =>
    edit({}, say('The chords seem to have slipped.', ['Move all to the next syllable', 'One by one'])),
  'W2.e': () =>
    list({
      t: 'Songs without a chart',
      sub: '14 came in before ordo kept chords',
      rows: [
        ['Be Thou My Vision', 'Drop the file here again', chip('No chart', 'bad')],
        ['Come, Thou Fount', 'Slides, orders and past plans stay', chip('No chart', 'bad')],
        ['Holy, Holy, Holy', '', chip('No chart', 'bad')],
      ],
    }),
  'W2.f': () =>
    list({
      t: 'Two lines differ',
      sub: 'Which is right?',
      rows: [
        ['When peace, like a river, attendeth my way', 'In the file', btn('Take this')],
        ['When peace like a river attendeth my way', 'On your slides', btn('Take this', 'go'), 'hi'],
        ['When sorrows like sea-billows roll', 'In the file', btn('Take this')],
        ['When sorrows like sea billows roll', 'On your slides', btn('Take this', 'go'), 'hi'],
      ],
    }),
  'W2.g': () => shot('W2.g', 'The demo: “Hx7” is no chord. It stays in its place, underlined'),
  'W2.h': () => edit({}, say('“G D A” was taken for words.', ['These are chords', 'Leave it'])),
  'W2.i': () => shot('W2.i', 'The demo: no key was given, so it asks'),
  'W2.j': () =>
    pdf(
      { marks: [] },
      say(
        '38 MB. Made smaller for the iPad: 3 MB. The original is kept. Shown as it is: no key change, no capo.',
      ),
    ),
  'W2.k': () =>
    list({
      t: 'Bring in songs',
      rows: [
        [
          'it-is-well.pdf.download',
          'This file is cut off: the download did not finish',
          chip('Not brought in', 'bad'),
          'bad',
        ],
      ],
      foot: say('Nothing was saved.', ['Paste the text instead']),
    }),
  'W3.1': () =>
    edit(
      { at: 1 },
      `<div class="veil low"><div class="ask"><h3>A chord over “river”</h3>${opts('D', 'Em', ['G'], 'A', 'Bm', 'G/B', 'A/C♯')}<div class="bs">${btn('◀ A letter left')}${btn('A letter right ▶')}${btn('Remove')}</div></div></div>`,
    ),
  'W3.2': () =>
    edit(
      { from: 0, n: 3, at: 0 },
      say('Intro, 4 bars. For the band only: it is on no screen.', ['Add a bar', 'Add a section'], 'ok'),
    ),
  'W3.3': () => edit({ notes: [['V1', 'Drums in on beat 3']] }),
  'W3.4': () => shot('W3.4', 'The demo: the same song, as a guitar with capo 2 reads it'),
  'W3.a': () =>
    edit(
      { notes: [['V1', 'Check: G has lost its word', 'bad']], at: 1 },
      say('The words changed. One chord has lost its place, and stands at the nearest.', [
        'It is right there',
        'Move it',
      ]),
    ),
  'W3.b': () => edit({ from: 1, n: 2 }),
  'W3.c': () => shot('W3.c', 'The demo: the intro is in the song, and has no slide'),
  'W3.d': () =>
    edit(
      { label: { V1: 'Verse 1 · 第一節', C: 'Chorus · 副歌' } },
      say(
        'The chords stand over the English line.',
        ['Put them over 中文', 'Hide the second language'],
        'ok',
      ),
    ),
  'W3.e': () =>
    edit(
      { notes: [['C', 'Sam is here too', 'me']] },
      ask('You both changed the chorus', '<p>Sam: <b>A</b> over “with”. You: <b>A7</b>.</p>', [
        'Take mine',
        'Take Sam’s',
      ]),
    ),
  'W3.f': () =>
    list({
      t: 'It Is Well: history',
      rows: [
        ['Now', 'Grace, 9:14', ''],
        ['Before the last change', 'Grace, 9:02', btn('Bring back', 'go'), 'hi'],
        ['As it came from the file', 'November 2', btn('Read it again')],
      ],
    }),
  'W3.g': () => edit({}, ask('Is this for good?', '', ['For the song', 'For this Sunday'])),
  'W36.1': () =>
    pdf(
      {
        marks: [
          ['Intro', 0, 'now'],
          ['Verse 1', 1],
          ['Chorus', 3],
        ],
        f: 'none',
        says: 'Marking',
      },
      say(
        'Touch where “Verse 2” begins. The others were found in the PDF’s own text.',
        ['It is not on this page'],
        'ok',
      ),
    ),
  'W36.2': () =>
    pdf(
      {
        marks: [
          ['Intro', 0],
          ['Verse 1', 1],
          ['Chorus', 3, 'now'],
        ],
      },
      say('Third chorus: the same place.', [], 'ok'),
    ),
  'W36.3': () =>
    pdf({
      half: 1,
      marks: [
        ['Chorus', 0, 'now'],
        ['Verse 2', 3],
      ],
    }),
  'W36.a': () => pdf({ marks: [], f: 'me', says: 'Turns by hand' }),
  'W36.b': () =>
    pdf(
      {
        marks: [
          ['Intro', 0],
          ['Verse 1', 2, 'bad'],
          ['Chorus', 3],
        ],
      },
      say('Hold the mark and move it.', ['Stay here']),
    ),
  'W36.c': () =>
    pdf({}, say('Not on the page: Instrumental', ['Same place as the intro', 'Leave the page where it is'])),
  'W36.d': () =>
    pdf({}, say('A newer PDF. The marks are from the old one: check them.', ['They are right', 'Move them'])),
  'W36.e': () =>
    pdf(
      {
        marks: [
          ['Intro', 0],
          ['Verse 1', 1],
          ['Chorus', 3, 'now'],
        ],
      },
      say('After the chorus: page 1. Written by Sam.', [], 'ok'),
    ),
  'W36.f': () => pdf({ half: 1 }),
  'W36.g': () =>
    leah(
      { f: 'none' },
      say('The PDF for piano does not open here. This is the chord chart.', ['Attach it again']),
    ),
  'W4.1': () =>
    plan(
      { m: { 4: ['Changed'] } },
      ask('It Is Well: key for this Sunday', opts('A', 'B♭', ['B'], 'C', 'D: the song’s own'), ['Use B']),
    ),
  'W4.2': () => shot('W4.2', 'The demo: this Sunday the chorus comes again at the end'),
  'W4.3': () =>
    plan(
      {},
      ask('It Is Well', '<p>Tempo <b>68</b></p><p>Note for the band: <b>Soft pad under the prayer</b></p>', [
        'Done',
      ]),
    ),
  'W4.4': () => plan({ leads: { 4: 'Jo leads' }, m: { 4: ['Soft pad'] } }),
  'W4.a': () =>
    plan(
      { m: { 4: ['PDF in D, we play in B', 'bad'] } },
      say('There is only a PDF in D.', ['Attach the one in B', 'Use the chord chart']),
    ),
  'W4.b': () =>
    chart({
      s: 'well',
      k: 'B',
      f: 'none',
      from: 2,
      n: 3,
      notes: [['V2', 'From here: D♭']],
      keysays: 'then D♭',
    }),
  'W4.c': () =>
    chart({
      s: 'well',
      k: 'B',
      f: 'none',
      from: 1,
      order: 'I V1 C V2 C',
      out: 'Verse 3',
    }),
  'W4.d': () =>
    plan(
      { m: { 4: ['Copied from December'], 5: ['Copied from December'] } },
      say('Two keys came along from last month.', ['Keep them', 'Use the songs’ own keys']),
    ),
  'W4.e': () => shot('W4.e', 'The demo: F♯ and G♭ are both there, each spelled as the key does'),
  'W4.f': () =>
    chart({
      s: 'well',
      k: 'B',
      f: 'none',
      from: 1,
      order: 'I V1 C V2 C C+2',
      new: [5],
      notes: [['C', 'Last time in D♭']],
    }),
  'W5.0': () => plan({ m: { 2: ['Added by Peter', 'me'] } }, say('Peter is here too.', [], 'ok')),
  'W5.a': () =>
    plan({ m: { 4: ['Two answers', 'bad'] } }, ask('Peter set A a minute ago. You set B.', '', ['B', 'A'])),
  'W5.b': () =>
    plan(
      { songs: SET.filter((_, i) => i !== 2) },
      say('Peter took out “Be Thou My Vision”. Your order is kept.', ['Bring it back']),
    ),
  'W5.c': () =>
    list({
      t: 'While you were offline',
      sub: 'Two things differ',
      rows: [
        ['It Is Well: A', 'Peter, yesterday', btn('Take')],
        ['It Is Well: B', 'You, without a connection', btn('Take', 'go'), 'hi'],
        ['Amazing Grace is last', 'You', btn('Take', 'go') + btn('Leave')],
      ],
    }),
  'W5.d': () =>
    plan(
      { act: 'Only to read' },
      say('You can see this plan. Ruth can let you change it: it counts at once.'),
    ),
  // ---- Get it to the band
  'W6.1': () =>
    plan(
      {},
      ask(
        'Before the band gets it',
        '<p><b>Be Thou My Vision</b> has no chart</p><p><b>It Is Well</b>: PDF in D, we play in B</p><p><b>Amazing Grace</b>: Sam says the recording does not open</p>',
        ['Ready all the same', 'Look at them'],
      ),
    ),
  'W6.2': () => set({ st: 'Ready for the band', m: {} }),
  'W6.3': () =>
    chat(
      '<b>Grace</b><br>Sunday, January 3 is ready.<br>1 Holy, Holy, Holy, G<br>2 Come, Thou Fount, G<br>3 Be Thou My Vision, D<br>4 It Is Well, <b>B</b><br>5 Amazing Grace, <b>B</b><br><u>Open the set</u>',
    ),
  'W6.4': () =>
    bare('9:41', '<span class="push"><b>ordo</b> Sunday, January 3 is ready. 5 songs</span>', 'lock'),
  'W6.a': () =>
    plan(
      {},
      say('Sunday is in two days, and the band still sees “Being planned”.', [
        'Ready for the band',
        'Not yet',
      ]),
    ),
  'W6.b': () =>
    who({
      rows: [
        ['Leah, guitar', 'Tuesday 20:10', chip('Ready', 'ok')],
        ['Sam, keys', 'Tuesday 21:32', chip('Ready', 'ok')],
        ['No device of Dan’s has opened it', 'ordo cannot know why', '', 'bad'],
      ],
    }),
  'W6.c': () =>
    set(
      { st: 'In Safari', tone: 'bad' },
      say('Open it from your Home Screen to keep it. The same set is on top there.', ['How do I add it?']),
    ),
  'W6.d': () =>
    chat('<b>Grace</b><br>It is ready, see above.', '<b>Dan</b><br>Got it, I have notifications off.'),
  'W6.e': () => phone('You need access', '<p>This set belongs to the worship team. Ask Ruth or Grace.</p>'),
  'W6.f': () =>
    set({ st: 'Being changed', tone: 'bad' }, say('Grace is still changing this set. Your copy stays.')),
  'W7.1': () => phone('Welcome to the band', `${code}<p>Scan it with the iPad’s camera, and sign in.</p>`),
  'W7.2': () =>
    list({
      t: 'Put ordo on your Home Screen',
      sub: 'Only there does your copy stay',
      rows: [
        ['1. Touch the share button', 'At the top of Safari', '⬆'],
        ['2. “Add to Home Screen”', 'Scroll down a little', '＋'],
        ['3. Open ordo from there', 'You stay signed in', '✓'],
      ],
    }),
  'W7.3': () =>
    list({
      t: 'What do you play?',
      rows: [
        ['Guitar', 'Chords, with a capo', '', 'hi'],
        ['Keys', 'Chords in the sounding key', ''],
        ['Bass', 'Numbers', ''],
        ['Vocals', 'Words only, large', ''],
        ['Drums', 'Order and notes', ''],
      ],
    }),
  'W7.4': () => set({ st: 'Ready for Sunday, 5 songs' }),
  'W7.a': () =>
    set(
      { st: 'In Safari', tone: 'bad' },
      say('This copy can be deleted by the iPad.', ['Put it on the Home Screen']),
    ),
  'W7.b': () =>
    phone(
      'Sign in once more',
      '<p>The app was added before you signed in, so it does not know you yet.</p>',
      btn('Sign in', 'go'),
    ),
  'W7.c': () =>
    set({
      st: 'Fetching: 2 of 5',
      tone: 'bad',
      m: { 3: ['Coming', ''], 4: ['Coming', ''], 5: ['Coming', ''] },
    }),
  'W7.d': () =>
    phone('This invitation has run out', '<p>It was good for ten minutes. Ruth can show you a new one.</p>'),
  'W7.e': () =>
    phone(
      'Not this account',
      '<p>You are signed in as leah.home@example.org. That address is not invited.</p>',
      btn('Use another account', 'go'),
    ),
  'W7.f': () =>
    list({
      t: 'This iPad has iPadOS 17',
      rows: [
        [
          'The screen may go dark while you play',
          'Set Auto-Lock to Never, in Settings',
          chip('Not on this iPad', 'bad'),
          'bad',
        ],
        ['Charts, keys, pedal', '', '✓'],
      ],
    }),
  'W7.g': () => ask0('Whose iPad is this?', ['Mine', 'The church’s']),
  'W7.h': () =>
    list({
      t: 'No room',
      sub: 'This set needs 40 MB. 12 MB are free',
      rows: [
        ['Sunday, January 3', 'Kept', '40 MB', 'hi'],
        ['Sunday, December 20', 'Goes first, by itself', '31 MB'],
        ['Sunday, December 13', 'Goes first, by itself', '28 MB'],
      ],
    }),
  'W8.1': () => shot('W8.1', 'The demo on a phone: numbers for the bass', 'ph'),
  'W8.2': () =>
    list({
      t: 'My chart',
      rows: [
        ['Size', '', 'A <b>A</b>'],
        ['Columns', '', opts('1', ['2'])],
        ['Pages or scrolling', '', opts(['Pages'], 'Scrolling')],
        ['Dark or light', '', opts(['Dark'], 'Light')],
        ['Who turns my pages', '', opts(['The band'], 'The band, by the song', 'Me')],
      ],
    }),
  'W8.3': () => shot('W8.3', 'The demo on a phone: capo 2, so D is read as C', 'ph'),
  'W8.a': () =>
    leah(
      { f: 'none' },
      ask(
        'Only for me',
        `<p>What the band plays stays B.</p><p>My capo</p>${opts('None', '2: reads A', ['4: reads G'])}`,
        ['Done'],
      ),
    ),
  'W8.b': () =>
    leah(
      { k: 'A', keysays: 'was B' },
      say('The key is now A. Capo 4 would read F. Capo 2 reads G.', ['Capo 2', 'Keep capo 4']),
    ),
  'W8.c': () => leah({}, say('Capo 4', ['No capo'])),
  'W8.d': () => leah({ big: 1, n: 2 }),
  'W8.e': () => leah({}, say('Signed in. Your capo, size and colours are back.', [], 'ok')),
  'W9.1': () =>
    plan(
      {
        st: 'Ready',
        stk: 'ok',
        act: 'Tell the band',
        m: { 4: ['A, was B'], 3: ['New'] },
      },
      say('Two changes since you said “Ready”.', ['Tell the band', 'Not yet']),
    ),
  'W9.2': () =>
    set({
      st: '2 changes since Tuesday',
      tone: 'bad',
      m: { 3: ['New', 'hi', 'hi'], 4: ['A, was B', 'hi', 'hi'] },
      songs: SET.map(([s, k]) => [s, s === 'well' ? 'A' : k]),
    }),
  'W9.a': () => set({ st: 'Copy from Tuesday', tone: 'bad' }),
  'W9.b': () => set({ st: 'Copy from Tuesday', tone: 'bad' }, say('No connection. There may be changes.')),
  'W9.c': () =>
    set({
      songs: SET.slice(0, 4),
      foot: '<h4 class="sub">Taken out</h4><ul><li><div><strong>Amazing Grace</strong><small>It still opens</small></div><span><b class="k">B</b></span></li></ul>',
    }),
  'W9.d': () =>
    plan(
      { st: 'Ready', stk: 'ok', act: 'Tell the band' },
      say('2 changes the band has not been told about.', ['Tell the band']),
    ),
  'W9.e': () =>
    plan(
      { st: 'Ready', stk: 'ok', act: 'Tell the band' },
      say('It Is Well is in B again. Nobody had fetched the change.', [], 'ok'),
    ),
  'W10.1': () =>
    phone(
      'Guest for this service',
      `${code}<p>Sunday, January 3, until this evening</p><p><small>Wi-Fi “Band”</small></p>`,
    ),
  'W10.2': () =>
    set({
      t: 'Guest for Sunday, January 3',
      sub: 'Until this evening · bass',
      st: 'Ready',
    }),
  'W10.3': () =>
    list({
      t: 'What to know',
      sub: 'Five songs, in the order they come',
      rows: [
        ['1. Holy, Holy, Holy', '84 · V1 V2', '<b class="k">G</b>'],
        ['2. Come, Thou Fount', '76 · V1 V2 · no bass in verse 1', '<b class="k">G</b>'],
        ['3. Be Thou My Vision', '96 · V1 V2', '<b class="k">D</b>'],
        ['4. It Is Well', '68 · I V1 C V2 In V3 C · ends on the chorus', '<b class="k">B</b>', 'hi'],
        ['5. Amazing Grace', '72 · V1 V2 V3', '<b class="k">B</b>'],
      ],
    }),
  'W10.a': () =>
    plan(
      { act: 'Ready for the band' },
      ask('Give someone this set?', '<p>Only this set, and only until this evening. No account.</p>', [
        'Show the code',
        'Not now',
      ]),
    ),
  'W10.b': () => paper({ num: 1, top: 'Printed 8:20 · Bass · Sunday, January 3' }),
  'W10.c': () =>
    bare(
      'This page can’t be opened',
      'Safari can’t find the server. ordo is not there to explain it, so the page with the code has the Wi-Fi’s name above.',
      'safari',
    ),
  'W10.d': () =>
    phone(
      'Guest for this service',
      '<p><b>7 devices</b> have used this code.</p>',
      btn('End it', 'go') + btn('Keep it'),
    ),
  'W10.e': () =>
    set({
      t: 'Guest for Sunday, January 3',
      sub: 'Until this evening · keys',
      st: 'Ready',
      m: { 4: ['PDF: not for guests', 'bad'] },
    }),
  'W10.f': () => well({ num: 1, says: 'Guest · until the service ends' }),
  'W10.g': () => well({ num: 1, says: 'Bass, on Sam’s iPad' }),
  // ---- Practise alone
  'W11.1': () =>
    set({
      st: '2 to learn',
      m: { 3: ['New for you', 'hi', 'hi'], 4: ['Not since March', 'hi', 'hi'] },
      songs: [SET[2], SET[3], SET[0], SET[1], SET[4]].map((x) => x),
      t: 'New and changed first',
      ...{
        m: {
          1: ['New for you', 'hi', 'hi'],
          2: ['Not since March', 'hi', 'hi'],
        },
      },
    }),
  'W11.2': () =>
    shot('W11.2', 'The demo on a phone: the song with its chords. The recording is still to come', 'ph'),
  'W11.3': () =>
    practice({ at: 1, says: 'Scrolling' }, say('It goes by the bars. Touch to hold.', ['Hold'], 'ok')),
  'W11.4': () => practice({}, say('“I know this”. Only you see that.', ['Take it back'], 'ok')),
  'W11.a': () =>
    well(
      { f: 'none', k: 'D', kk: 'odd', keysays: 'only to practise' },
      say('Recording in D, we play in B.', ['Back to B']),
    ),
  'W11.b': () =>
    well(
      { f: 'none', at: -1, on: -1 },
      say('The recording is not in our order.', ['Show the song’s own order']),
    ),
  'W11.c': () =>
    bare(
      'Video unavailable',
      'The other app says it. Back in ordo: “This link does not work” tells Grace.',
      'safari',
    ),
  'W11.d': () => practice({ at: 1, on: 1 }, say('Where you were: verse 2.', [], 'ok')),
  'W11.e': () => well({ f: 'none', k: 'D', kk: 'odd', keysays: 'Sunday: B' }),
  'W12.a': () =>
    practice({ at: 1, on: 1, says: 'Again and again' }, say('Verse 2, at 72. Third time.', ['Stop'], 'ok')),
  'W12.b': () => practice({ at: 0, bpm: 58, beat: 1, says: '80%' }),
  'W12.c': () =>
    practice({ words: 1, big: 1, n: 2 }, say('Every third word is hidden.', ['Hide more', 'Show all'], 'ok')),
  'W12.d': () =>
    chart(
      {
        s: 'well',
        k: 'B',
        f: 'none',
        from: 5,
        n: 1,
        says: 'The last line, and the next song',
      },
      say('Then: Amazing Grace, in B. “Amazing grace, how sweet the sound”', [], 'ok'),
    ),
  'W12.e': () =>
    set({
      t: 'Only what is new to me',
      sub: '2 songs, 1 section',
      st: 'Practice',
      songs: [SET[2], SET[3]],
    }),
  'W12.f': () =>
    practice(
      {},
      ask(
        'G/B',
        '<svg class="neck" viewBox="0 0 120 130" aria-label="Where the fingers go"><path d="M10 20H110M10 45H110M10 70H110M10 95H110M10 120H110M10 20V120M30 20V120M50 20V120M70 20V120M90 20V120M110 20V120" stroke="currentColor"/><circle cx="30" cy="57" r="8"/><circle cx="90" cy="82" r="8"/><circle cx="110" cy="82" r="8"/></svg>',
        ['Close'],
      ),
    ),
  'W12.g': () => well({ f: 'none', says: 'The whole set · 14:20' }),
  'W12.h': () => practice({ words: 1 }, say('Record myself: not dependable in a web app yet.')),
  'W12.i': () =>
    practice({}, say('The church’s own recording, in B, at 80%. It may stop when you leave ordo.', ['Stop'])),
  'W12.j': () =>
    list({
      t: 'Recordings',
      rows: [
        ['The recording', 'Opens in another app', '↗'],
        ['Without the guitar', 'A service for practice tracks', '↗'],
      ],
    }),
  'W12.k': () => practice({ at: 1, says: 'Held' }, say('Touch to go on from here.', ['Go on'])),
  'W12.l': () => practice({ bpm: '?' }, ask('Tempo?', '<p>Tap it four times.</p>', ['Tap'])),
  'W12.m': () => practice({ beat: 1 }, say('This beat is this iPad’s own. Two iPads do not flash together.')),
  'W12.n': () => practice({ beat: 1, says: 'No sound' }),
  'W12.o': () => leah({}, say('The service has begun. Practice is over: B, capo 4, our order.', [], 'ok')),
  'W13.0': () =>
    leah(
      { f: 'none', notes: [['V1', 'Light here', 'me']] },
      say('No connection. Your capo and 1 note go to church when you are home.', [], 'ok'),
    ),
  'W13.a': () =>
    set(
      {
        st: 'Not on this iPad',
        tone: 'bad',
        m: {
          1: ['Not here', 'bad'],
          2: ['Not here', 'bad'],
          3: ['Not here', 'bad'],
          4: ['Not here', 'bad'],
          5: ['Not here', 'bad'],
        },
      },
      say('A phone as a hotspot for a minute is enough.', ['Open last Sunday’s']),
    ),
  'W13.b': () =>
    set({
      st: '3 of 5 songs',
      tone: 'bad',
      m: { 4: ['PDF missing', 'bad'], 5: ['Not here', 'bad'] },
    }),
  'W13.c': () =>
    set({ st: 'Fetching again', tone: 'bad' }, say('This iPad deleted the copy on Friday, January 1.')),
  'W13.d': () =>
    set(
      { st: 'Copy from December 12', tone: 'bad' },
      say('Three weeks old. It stays readable until this service is over.'),
    ),
  'W13.e': () =>
    set(
      { st: 'Copy from Friday', tone: 'bad' },
      say('Sign in when you have a connection. The set stays open.'),
    ),
  'W13.f': () =>
    well(
      {
        f: 'none',
        notes: [
          ['C', 'Softer', 'me'],
          ['C', 'Softer, no drums', 'me'],
        ],
      },
      say('You wrote this note twice, on two devices. Both are kept.'),
    ),
  // ---- Practise together
  'W14.1': () => leah({ f: 'none' }, say('Grace is leading.', ['Follow Grace', 'Not now'])),
  'W14.2': () => well({ num: 1, f: 'grace' }),
  'W14.3': () =>
    chart(
      { s: 'well', k: 'B', f: 'lead', at: 4, on: 4, from: 3 },
      say('From the instrumental. Five follow you.', [], 'ok'),
    ),
  'W14.a': () =>
    leah({ f: 'grace', says: 'Grace is away' }, say('Grace is not leading at the moment. You turn.')),
  'W14.b': () =>
    leah({ f: 'grace', says: 'Following Ben', at: 2, on: 2 }, say('Ben leads now.', ['Take it back'], 'ok')),
  'W14.c': () =>
    leah({ f: 'grace' }, say('The booth is running now.', ['Follow the booth', 'Stay with Grace'])),
  'W14.d': () => leah({ f: 'off' }, say('Grace is leading: chorus.', ['Follow Grace'])),
  'W14.e': () => leah({ f: 'me', at: 1 }, say('The band is at: Chorus', ['Go there'], 'ok')),
  'W14.f': () =>
    leah({ f: 'none' }, say('Leading needs the hub, and it is not in reach. Everyone turns alone.')),
  'W15.1': () =>
    well(
      { f: 'lead', k: 'B' },
      ask('Key for everyone', opts('G', 'A♭', ['A'], 'B♭', 'B: planned'), ['Set A for everyone']),
    ),
  'W15.2': () =>
    leah({ k: 'A', capo: 2, keysays: 'was B' }, say('Now in A. Your capo is 2.', ['Right'], 'ok')),
  'W15.3': () => well({ f: 'lead', k: 'A' }, say('Tried in A.', ['Keep for Sunday', 'Back to B'], 'ok')),
  'W15.a': () =>
    leah(
      { f: 'off', says: 'Not connected' },
      ask('Everyone is in …', opts('G', 'A♭', ['A'], 'B♭', 'B', 'C', 'D'), ['Mine too']),
    ),
  'W15.b': () => leah({}, say('Now in A', ['Show it'])),
  'W15.c': () =>
    pdf(
      { kk: 'odd', keysays: 'PDF. We play in A' },
      say('PDF in B, we play in A.', ['Chord chart in A', 'Keyboard: transpose −2']),
    ),
  'W15.d': () =>
    leah(
      { k: 'F', capo: 0, keysays: 'was B' },
      say('Take the capo off. You read F. Capo 1 reads E.', ['No capo', 'Capo 1']),
    ),
  'W15.e': () =>
    list({
      t: 'Tried today',
      sub: 'It Is Well',
      rows: [
        ['B', '19:42', btn('Take')],
        ['A', '19:50', btn('Take', 'go'), 'hi'],
        ['A♭', '19:55', btn('Take')],
        ['G', '20:01', btn('Take')],
      ],
    }),
  'W15.f': () =>
    well({ f: 'lead', k: 'A' }, ask('Practice is over. Keep A for Sunday?', '', ['Keep A', 'No, back to B'])),
  'W15.g': () =>
    well(
      {},
      ask(
        'Only for me',
        `<p>My reading key</p>${opts('A', ['B'], 'C')}<p><small>Grace sets the key for everyone.</small></p>`,
        ['Done'],
      ),
    ),
  'W15.h': () => well({ f: 'band' }, say('Only Booth can change it for everyone now. Tell Vic.')),
  'W16.0': () =>
    well(
      { f: 'lead' },
      ask('Order for everyone', opts('I', 'V1', 'C', ['C'], 'V2', 'In', 'V3', 'C'), ['Try it', 'Drop it']),
    ),
  'W16.a': () =>
    well(
      { order: 'I V1 C V2 C C In V3 C', new: [5], on: 2 },
      say('From the next time through: chorus twice.'),
    ),
  'W16.b': () => booth({ at: 2 }, say('Grace put a chorus after verse 2.', ['Keep it', 'Take it back'])),
  'W16.c': () => well({ order: 'I V1 C V2 C C In V3 C', new: [5] }),
  'W16.d': () =>
    well(
      { f: 'lead', from: 3, at: 4 },
      ask('A new section', '<p>One for the band is there at once. New words need slides.</p>', [
        'Instrumental, 8 bars',
        'New words …',
      ]),
    ),
  'W16.e': () =>
    plan(
      { m: { 4: ['Practised, not kept'] } },
      say('Thursday’s order: chorus twice after verse 2.', ['Take it for Sunday']),
    ),
  'W17.0': () =>
    well(
      { f: 'none', at: 3 },
      ask(
        'Verse 2',
        `${opts(['Drums out'], 'Keys only', 'Build', 'Soft', 'Hold', 'Cut', '2×')}<p>For ${btn('Everyone', 'pick')} ${btn('Only me')}</p>`,
        ['Put it there', 'Type …'],
      ),
    ),
  'W17.a': () =>
    well(
      { f: 'none', notes: [['C', 'Was at the bridge: Build', 'bad']] },
      say('The place of this note is gone. It moved here.', ['Right here', 'Delete it']),
    ),
  'W17.b': () =>
    well(
      { f: 'none', notes: [['C', 'I always miss this one', 'all']] },
      say('Everyone can read this note.', ['Take it back']),
    ),
  'W17.c': () =>
    well(
      {
        f: 'none',
        notes: [
          ['V1', '●'],
          ['C', '●'],
          ['V2', '●'],
        ],
      },
      say('Notes are folded away.', ['Show them'], 'ok'),
    ),
  'W17.d': () =>
    well(
      { f: 'none' },
      ask(
        'Your own words',
        '<p class="field">|</p><p>No keyboard? The pedal counts as one, and the iPad hides its own. Switch the pedal off.</p>',
        ['Use one of the usual words'],
      ),
    ),
  'W17.e': () =>
    plan(
      { t: 'Sunday, January 31' },
      ask('Four notes came along with the copy', '', [
        'Leave them behind',
        'Keep for the song',
        'Look at each',
      ]),
    ),
  'W17.f': () => well({ f: 'off', notes: [['V2', 'Drums out · not sent yet', 'bad']] }),
  'W18.0': () =>
    booth({
      mode: 'reh',
      side: 'What the band sees',
      pads: [
        ['Order', 'I V1 C V2 In V3 C'],
        ['Verse 2', 'Drums out'],
        ['Chorus', 'Build'],
        ['Six iPads follow', ''],
      ],
    }),
  'W18.a': () =>
    booth(
      { mode: 'reh' },
      say('“It Is Well” was corrected in the library. The service has the earlier version.', [
        'Take the newer one',
        'Leave it',
      ]),
    ),
  'W18.b': () =>
    booth(
      { mode: 'off', t: 'Sunday, January 3' },
      ask('Thursday’s practice is still on', '<p>Its changes are kept.</p>', [
        'End it and go live',
        'Go back',
      ]),
    ),
  'W18.c': () =>
    booth(
      { mode: 'off' },
      ask('Was this a practice?', '<p>Then it is not in the list of songs played.</p>', [
        'Yes, a practice',
        'No, a service',
      ]),
    ),
  'W18.d': () => booth({ mode: 'reh' }, say('It is 10:00.', ['Go live from this slide'])),
  'W18.e': () => booth({ mode: 'reh', top: btn('Show the audience', 'pick') }),
  // ---- The morning
  'W19.0': () => checks(),
  'W19.a': () => checks(),
  'W19.b': () => checks({ top: '<div class="ans bad">Copy from 7:40</div>' }),
  'W19.d': () =>
    checks({
      rows: [
        ['Charts, PDFs and fonts', '5 songs', '✓'],
        ['Goes on without the hub', 'Paired with the booth. Not with the spare', btn('Pair it', 'go'), 'bad'],
        ['Press your pedal', '', chip('It works', 'ok')],
      ],
    }),
  'W19.g': () => checks({}, say('Press your pedal: it lights up here.', ['◀', '▶'], 'ok')),
  'W19.h': () =>
    list({
      t: 'Three things ordo cannot see',
      rows: [
        ['Battery, and the charger', 'At the top right of the screen', '☑'],
        ['Do Not Disturb', 'Swipe down from the top right', '☑'],
        ['Orientation lock', 'In the same place', '☐', 'hi'],
      ],
    }),
  'W19.i': () =>
    set({
      st: '1 song is missing',
      tone: 'bad',
      m: { 4: ['Not here. Fetching …', 'bad', 'bad'] },
    }),
  'W19.j': () =>
    set(
      { st: 'Copy from Saturday', tone: 'bad' },
      say('Connected to Wi-Fi, but not to ordo. The band’s network is “Band”.'),
    ),
  'W19.k': () =>
    checks({}, say('A new version of ordo is there. It waits until after the service.', [], 'ok')),
  'W19.l': () =>
    checks({
      top: '<div class="ans bad">1 thing to do</div>',
      rows: [
        ['The iPad was updated in the night', 'So this was checked again', '✓'],
        ['The screen stays on', 'The iPad has taken it back', btn('Ask for it again', 'go'), 'bad'],
        ['Press your pedal', '', chip('It works', 'ok')],
      ],
    }),
  'W19.m': () =>
    list({
      t: 'The pedal does nothing',
      sub: 'Try these in this order',
      rows: [
        ['1. Its battery', '', ''],
        ['2. Bluetooth, in the iPad’s settings', '', ''],
        ['3. Its keyboard mode', 'As a mouse it sends nothing to a web app', '', 'hi'],
        ['4. Without it', 'Follow the band, or touch the edge', ''],
      ],
    }),
  'W19.n': () =>
    set({
      st: '1 change since 7:40',
      tone: 'bad',
      m: { 4: ['A, was B', 'hi', 'hi'] },
    }),
  'W20.a': () =>
    who({
      sub: 'Devices that opened this set. ordo does not know who plays today: count them',
    }),
  'W21.0': () =>
    leah({ f: 'none' }, say('The booth is running Sunday, January 3.', ['Follow the booth', 'Not now'])),
  'W21.a': () =>
    leah(
      { f: 'off' },
      say('This iPad is in another network: “Guests”. The booth is in “Band”.', ['How do I change it?']),
    ),
  'W21.b': () => leah({ at: 2, says: 'Connecting anew …', f: 'off' }),
  'W21.c': () =>
    leah(
      { says: 'Following: Chinese service', f: 'off' },
      ask('Which one?', '', ['Sunday, January 3', 'Chinese service']),
    ),
  'W21.d': () => leah({ f: 'off', at: -1 }, say('The booth runs another set: December 27.')),
  'W21.e': () => booth({ at: 3 }),
  'W21.f': () =>
    booth({
      pads: [
        ['Grace, guitar', 'Follows'],
        ['Leah, guitar', 'Follows the hub only', 'bad'],
        ['Sam, keys', 'Follows'],
        ['', btn('Let Leah’s iPad follow', 'go')],
      ],
    }),
  'W21.g': () =>
    booth({
      pads: [
        ['Grace, guitar', 'Follows'],
        ['Leah, guitar', 'Touched just now', 'hi'],
        ['Sam, keys', 'Follows'],
      ],
    }),
  'W21.h': () =>
    leah(
      { f: 'off', at: 3, says: 'You are ahead' },
      say('The band is at: Chorus', ['Back to the band', 'My pedal only moves within the section']),
    ),
  'W22.0': () =>
    set({
      st: 'Changed since 8:30',
      tone: 'bad',
      m: { 2: ['Skipped', ''], 4: ['A, was B', 'hi', 'hi'] },
      songs: SET.map(([s, k]) => [s, s === 'well' ? 'A' : k]),
    }),
  'W22.a': () =>
    leah(
      { k: 'A', capo: 2 },
      ask(
        'Changed while you were away',
        '<p><b>It Is Well</b> is in A.</p><p><b>Come, Thou Fount</b> is skipped.</p>',
        ['Show the chart'],
      ),
    ),
  'W22.b': () =>
    who({
      rows: [
        ['Leah, guitar', 'Has the change', chip('9:12', 'ok')],
        ['Sam, keys', 'Does not have the change yet', chip('Not connected', 'bad'), 'bad'],
        ['Ivy, bass', 'Has the change', chip('9:12', 'ok')],
      ],
    }),
  'W22.c': () =>
    paper({
      k: 'A',
      top: 'Printed 9:14 · replaces the sheet of 8:20 · Guitar',
    }),
  'W22.d': () => booth({ at: 1 }, say('Grace set A. You changed the order. Both are done.', [], 'ok')),
  'W22.e': () =>
    plan(
      { m: { 4: ['A, was B'] }, st: 'Ready', stk: 'ok', act: 'Print' },
      say('It Is Well is in A for everyone.', ['Undo']),
    ),
  'W23.0': () =>
    phone(
      'Use this one for today',
      `${code}<p>Scan it from Grace’s iPad, or anyone’s.</p>`,
      btn('Keys', 'pick') + btn('Guitar') + btn('Bass') + btn('Vocals'),
    ),
  'W23.a': () =>
    ask0(
      'What do you play today?',
      ['Guitar', 'Keys', 'Bass', 'Vocals', 'Drums'],
      'The church’s iPad. No one has to sign in',
    ),
  'W23.b': () =>
    set(
      { t: 'Guest on this iPad', st: 'Ready', sub: 'Today only · keys' },
      say('When you are done:', ['Give it back']),
    ),
  'W23.c': () => paper(),
  'W23.d': () => well({ big: 1, cols: 1, n: 3, says: 'For two people · no capo' }),
  'W23.e': () =>
    list({
      t: 'Sunday morning',
      sub: 'Vic’s list in Booth',
      rows: [
        ['Screens are on', '', '☑'],
        ['Print the set in case everything fails', 'In the keys the room hears', '☐', 'hi'],
        ['The spare computer is ready', '', '☑'],
      ],
    }),
  // ---- The service
  'W24.1': () => leah({ at: 0, on: 0, from: 0 }),
  'W24.2': () => leah({ at: 2, on: 2, from: 2, n: 4 }),
  'W24.3': () =>
    chart(
      { s: 'grace', k: 'B', capo: 4, at: -1, on: -1, big: 0, n: 1 },
      ask('Next: Amazing Grace', '<p class="huge">B <small>capo 4, read G · 72</small></p>'),
    ),
  'W24.4': () =>
    well({
      drums: 1,
      beat: 1,
      from: 0,
      notes: [
        ['V2', 'Drums out'],
        ['C', 'Build'],
      ],
    }),
  'W24.a': () =>
    leah({ at: 1, on: 1, from: 1 }, say('The next section is in view already.', ['Go on by myself'], 'ok')),
  'W24.b': () => leah({ at: 4, on: 4, from: 4, n: 2 }, say('It came too early.', ['Stay here'])),
  'W24.c': () => leah({ f: 'me', at: 1 }),
  'W24.d': () => leah({ f: 'band' }, '<div class="palm" aria-label="A hand rests on the screen"></div>'),
  'W24.e': () => leah({}, say('Back where you were: It Is Well, chorus.', [], 'ok')),
  'W24.f': () => leah({}, '<div class="over"><b>Messages</b> Are you coming to lunch?</div>'),
  'W24.g': () =>
    leah(
      { dim: 1 },
      '<div class="dim"></div>' +
        say('The iPad has let the screen go dark: its battery is low.', ['Keep it on']),
    ),
  'W24.h': () => leah({ light: 1 }),
  'W24.i': () =>
    leah(
      { notes: [['C', 'Wrong here', 'bad']] },
      say('Marked for after the service.', ['Take it back'], 'ok'),
    ),
  'W25.1': () => shot('W25.1', 'The demo: Vic goes back to the chorus with one press', 'pc'),
  'W25.2': () =>
    well({
      order: 'I V1 C C V2 In V3 C',
      on: 3,
      new: [3],
      says: 'Chorus, again',
    }),
  'W25.3': () =>
    well({
      order: 'I V1 C V2 C',
      out: 'Verse 3',
      at: 5,
      on: -1,
      from: 4,
      n: 2,
    }),
  'W25.a': () =>
    well(
      { at: 4, on: 4, from: 4 },
      ask('Where are they?', opts('Intro', 'Verse 1', ['Chorus'], 'Verse 2', 'Instrumental', 'Verse 3')),
    ),
  'W25.b': () => well({ order: 'I V1 C V2 C In V3 C', on: 4 }),
  'W25.c': () => booth({ at: 2 }, say('Grace: “Again”', ['Chorus again', 'No'])),
  'W25.d': () =>
    chart(
      { s: 'grace', k: 'G', at: 2, on: 2, from: 1 },
      say('Grace went up. Only for you, until the song ends.', ['+½  G → A♭', '+1  G → A']),
    ),
  'W25.e': () => well({ at: 5, on: 6, from: 5, n: 1 }, say('Next: Amazing Grace', ['Go there'], 'ok')),
  'W25.f': () => leah({ f: 'off', at: 1 }, say('The band is at: Verse 3', ['Back to the band'])),
  'W26.0': () =>
    leah(
      { s: 'grace', f: 'off', at: -1, on: -1, from: 0 },
      say('It Is Well', ['Back to the band: Chorus'], 'ok'),
    ),
  'W26.a': () =>
    leah(
      { s: 'grace', f: 'off', at: -1, on: -1, from: 1 },
      say('The next song has begun: Amazing Grace.', ['Back to the band: Verse 1']),
    ),
  'W26.b': () => set({ st: 'The band is at song 4', m: { 4: ['On now', 'ok', 'hi'] } }),
  'W27.1': () => well({ at: 4, on: 4, from: 4, n: 2 }),
  'W27.2': () => leah({ at: 2, says: 'Following the band' }),
  'W27.3': () =>
    chart(
      { s: 'grace', k: 'B', capo: 4, at: -1, on: -1, says: 'After the talk' },
      say('Next: Amazing Grace. The iPad may sleep.', [], 'ok'),
    ),
  'W27.4': () => chart({ s: 'grace', k: 'B', capo: 4, at: 0, on: 0 }),
  'W27.a': () => well({ at: 3, on: 3, from: 3, n: 2 }),
  'W27.b': () => well({ at: 3, on: 4, from: 3, n: 3 }),
  'W27.c': () =>
    chart(
      { s: 'grace', k: 'A', capo: 2, at: 0, on: 0 },
      ask('Changed: last song in A', '', ['Show the chart']),
    ),
  'W27.d': () => chart({ s: 'grace', k: 'B', capo: 4, f: 'off', at: 0, on: 0 }),
  'W27.e': () =>
    chart(
      { s: 'grace', k: 'B', capo: 4, f: 'off' },
      say('The hub is away. Leave ordo open during the talk, and it goes on following.'),
    ),
  'W28.1': () => leah({ at: 2 }, say('Next: Amazing Grace, in G. From Grace.', ['Have a look'], 'ok')),
  'W28.2': () => shot('W28.2', 'The demo: a song nobody planned, found by a word', 'pc'),
  'W28.3': () =>
    list({
      t: 'Played on January 3',
      rows: [
        ['1. Holy, Holy, Holy', '', 'G'],
        ['2. Be Thou My Vision', '', 'D'],
        ['3. It Is Well', '', 'A'],
        ['4. Amazing Grace', 'Not in the plan', 'G', 'hi'],
      ],
    }),
  'W28.a': () =>
    list({
      t: 'All songs on this iPad',
      sub: 'Words and chords, without a connection',
      rows: [
        ['Abide with Me', '', 'D'],
        ['Amazing Grace', '', 'G', 'hi'],
        ['Blessed Assurance', '', 'C'],
      ],
    }),
  'W28.b': () =>
    list({
      t: 'Search: living hope',
      rows: [['Not here', 'Grace calls the chords', '', 'bad']],
    }),
  'W28.c': () => chart({ s: 'grace', k: 'G', words: 1, at: 0, on: 0, says: 'Words only' }),
  'W28.d': () =>
    booth(
      { s: 'grace', at: 0 },
      say('Grace has “Amazing Grace”, you have “Amazing Grace (hymnal)”.', ['Take Grace’s']),
    ),
  'W28.e': () => leah({ at: 2 }, say('Next: Abide with Me, in D. It was Amazing Grace.', ['Have a look'])),
  'W29.2': () => leah({ says: 'Following the booth, without the hub' }),
  'W29.3': () => leah({ f: 'off' }),
  'W29.4': () =>
    leah({ f: 'off', at: 1 }, say('It is back. The band is at: Verse 2', ['Back to the band'], 'ok')),
  'W29.a': () =>
    leah(
      {},
      say('The internet is gone. Nothing changes here, if the router knows the hub’s name.', [], 'ok'),
    ),
  'W29.b': () => leah({ says: 'Following the booth, without the hub' }),
  'W29.c': () =>
    leah(
      { f: 'off' },
      say('This iPad has lost the booth. You turn. Between songs a code each way brings it back.', [
        'Not now',
      ]),
    ),
  'W29.d': () =>
    booth({
      pads: [
        ['Six iPads', 'Lost when this page was loaded again', 'bad'],
        ['', btn('Show the code', 'go')],
      ],
    }),
  'W29.e': () => leah({ f: 'off', says: 'Not following: no Wi-Fi' }),
  'W29.f': () => leah({ says: 'Following through the hub' }),
  'W29.g': () =>
    leah({ f: 'off' }, say('The connection came and went three times. It waits for you.', ['Follow again'])),
  'W29.h': () => leah({ f: 'off', says: 'The booth is away' }),
  'W29.i': () => leah({ says: 'Following the spare' }),
  'W29.j': () =>
    booth({
      pads: [
        ['Grace, guitar', 'Follows'],
        ['Leah, guitar', 'Not following', 'bad'],
        ['Sam, keys', 'Follows'],
        ['Ivy, bass', 'Follows'],
      ],
    }),
  'W29.k': () => leah({ f: 'off', says: 'Not following · by battery' }),
  'W30.0': () => leah({}, say('Back where you were.', [], 'ok')),
  'W30.a': () =>
    leah(
      { f: 'me', says: 'Simple view' },
      say('ordo closed twice. Until the service ends: words and chords, no following.'),
    ),
  'W30.b': () => leah({ f: 'me', says: 'This song as text' }),
  'W30.c': () => pdf({ f: 'me', says: 'One page at a time' }),
  'W30.d': () => bare('Enter passcode', '○ ○ ○ ○ ○ ○', 'lock'),
  'W30.e': () => bare('', '<span class="batt"></span>', 'lock'),
  'W30.f': () => leah({ f: 'band' }),
  'W30.g': () => leah({ f: 'off' }, say('Not following. Turn by hand.')),
  'W30.h': () => leah({}),
  'W31.0': () => set({ t: 'Second service', sub: '11:30 · 5 songs', st: 'Ready · 11:12' }),
  'W31.a': () =>
    plan(
      { t: 'Second service, January 3' },
      ask('Take over the changes of the first service?', '<p>It Is Well in A · chorus twice · one note</p>', [
        'All',
        'One by one',
        'None',
      ]),
    ),
  'W31.b': () =>
    leah({ f: 'none' }, ask('Two services are running', '', ['English service', 'Chinese service'])),
  'W31.c': () => checks({ sub: 'Second service · 11:30' }),
  'W31.d': () =>
    chart(
      {
        s: 'grace',
        k: 'B',
        capo: 4,
        f: 'off',
        says: 'The first service is still on',
      },
      say('It is 11:20.', ['Next service']),
    ),
  'W32.1': () =>
    list({
      t: 'Retreat',
      sub: 'Five sets on this iPad',
      top: '<div class="ans ok">Ready for 5 sets</div>',
      rows: [
        ['Friday evening', '3 songs', '✓'],
        ['Saturday morning', '4 songs', '✓'],
        ['Saturday evening', '4 songs', '✓'],
        ['Sunday morning', '5 songs', '✓'],
        ['Sunday, farewell', '2 songs', '✓'],
        ['Paired', 'The laptop, and the spare', '✓'],
      ],
    }),
  'W32.2': () => leah({ says: 'Following the booth, without the hub' }),
  'W32.3': () =>
    leah({
      k: 'A',
      capo: 2,
      says: 'Following the booth, without the hub',
      keysays: 'was B',
    }),
  'W32.4': () =>
    set({
      t: 'Retreat',
      st: 'All sent',
      sub: '3 notes and 1 capo went to the hub',
    }),
  'W32.a': () =>
    leah(
      { f: 'none' },
      ask(
        'Let this iPad meet the booth',
        '<p>Hold it near the laptop. They find each other by sound, or with a code each way.</p>',
        ['By sound', 'With a code'],
      ),
    ),
  'W32.b': () =>
    set(
      { t: 'Retreat', st: 'No set on this iPad', tone: 'bad', songs: [] },
      say('A phone’s hotspot for a minute, if there is a signal.'),
    ),
  'W32.c': () =>
    phone('Meet the booth again', `${code}<p>The laptop’s camera reads this. Then read the laptop’s.</p>`),
  'W32.d': () =>
    list({
      t: 'Before you leave',
      rows: [
        ['Flight mode on, then Wi-Fi on', 'So that it does not go to mobile data', '☑'],
        ['“Use without internet?” Yes', 'When the iPad asks', '☐', 'hi'],
      ],
    }),
  'W32.e': () =>
    set(
      { t: 'Saturday evening', st: 'Friday’s set', tone: 'bad' },
      say('Follow the booth once, and this iPad has the new one.', ['Follow the booth']),
    ),
  'W32.f': () => well({}, say('Only Booth can change it for everyone now.')),
  'W32.g': () => booth({ s: 'grace', mode: 'off' }, say('Words only. Paste it with its chords.', ['Paste'])),
  'W32.h': () => leah({ says: 'Following the spare' }),
  'W32.i': () =>
    list({
      t: 'Changed at church and at the retreat',
      sub: 'It Is Well, verse 1',
      rows: [
        ['Em7 over “sorrows”', 'Church, Saturday. This stays unless you choose', chip('Stays', 'ok')],
        ['Bm over “sorrows”', 'Retreat, Sunday', btn('Take ours', 'go'), 'hi'],
      ],
    }),
  'W32.j': () => set({ t: 'Retreat', st: '3 notes not sent yet', tone: 'bad' }),
  // ---- Afterwards
  'W33.a': () =>
    plan(
      { t: 'Sunday, January 31' },
      say('It Is Well. Last time in A.', ['Take A', 'B, as the song has it']),
    ),
  'W33.b': () =>
    plan(
      { t: 'Sunday, January 31' },
      ask('It Is Well', opts(['D: the song’s own'], 'B: for Jo'), ['Use it']),
    ),
  'W33.c': () =>
    list({
      t: 'It Is Well: history',
      rows: [
        ['Key A, kept from January 3', 'Grace, Monday', ''],
        ['Key D', 'Before that', btn('Bring back', 'go'), 'hi'],
      ],
    }),
  'W34.a': () => report({}, say('“A New Song” has no number.', ['Add it. Earlier services get it too'])),
  'W34.b': () =>
    report({
      rows: [
        ['January 3, 10:00', 'Service', chip('Counts', 'ok')],
        ['January 1, 19:30', 'Practice', chip('Left out'), 'hi'],
        ['December 27, 10:00', 'Service', chip('Counts', 'ok')],
      ],
      t: 'What counts',
    }),
  'W34.c': () =>
    report({
      rows: [
        ['Come, Thou Fount', 'Planned, and never on a screen', btn('Add it all the same'), 'hi'],
        ['Amazing Grace', 'On the screens, not planned', chip('Counts', 'ok')],
      ],
      t: 'Played on January 3',
    }),
  'W34.d': () => report({ sub: 'From before January 3, 2026 there is only how often' }),
  'W35.0': () =>
    access(
      {},
      ask('End Jo’s access?', '<p>Everything of ordo on Jo’s iPad goes when it next meets the hub.</p>', [
        'End it',
        'Only this iPad',
      ]),
    ),
  'W35.b': () => leah({ f: 'none' }, say('Saving and printing is for those who may prepare plans.')),
  'W35.c': () => leah({}, say('Your access has ended. This set stays open until the service is over.')),
  'W35.d': () =>
    list({
      t: 'Grace has left',
      rows: [
        ['12 plans, 40 songs, notes for everyone', 'They belong to Booth', chip('Stay', 'ok')],
        ['Private notes', 'They were Grace’s', chip('Gone')],
      ],
    }),
};
/** One question on an empty page. */
function ask0(t, b, small = '') {
  return `<div class="scr desk">${ask(t, small ? `<p>${small}</p>` : '', b).replace('veil', 'veil clear')}</div>`;
}
/** Words in quotation marks: what the document says stands on the screen. */
const quoted = (t) => [...t.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' · ');
/** [html or shot, whether it is ordo itself] of an item. */
function frame(i) {
  const own = F[i.id];
  if (own) return own();
  const base = BASE[i.id.split('.')[0]]();
  const q = i.kind === 'fail' ? quoted(i.shows) : '';
  return q && typeof base === 'string' ? base.replace(/<\/div>\s*$/, `${say(esc(q))}</div>`) : base;
}
