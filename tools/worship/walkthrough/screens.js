// The screens the walkthrough draws: what prd/16 asks for, and nothing of ordo's own code. 1180 x 820, an iPad on its side.
const esc = (t) =>
  String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const FLATKEYS = ['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb'];
const DEGREE = ['1', '♭2', '2', '♭3', '3', '4', '♭5', '5', '♭6', '6', '♭7', '7'];
const at = (n) => Math.max(SHARP.indexOf(n), FLAT.indexOf(n));
const up = (n, by) => (at(n) + by + 24) % 12;
const nice = (t) => t.replace(/b/g, '♭').replace(/#/g, '♯');
/** A chord of a song in `from`, as it reads in `to`, or as a number. */
function read(chord, from, to, numbers) {
  return chord
    .split('/')
    .map((part) => {
      const [, root, rest] = /^([A-G][#b]?)(.*)$/.exec(part) ?? [undefined, '', part];
      if (!root) return part;
      if (numbers) return DEGREE[(at(root) - at(from) + 12) % 12] + rest;
      return nice((FLATKEYS.includes(to) ? FLAT : SHARP)[up(root, at(to) - at(from))]) + rest;
    })
    .join('/');
}
const keyUp = (key, by) =>
  (['C#', 'D#', 'G#', 'A#'].includes(SHARP[up(key, by)]) ? FLAT : SHARP)[up(key, by)];

// All in the public domain. [name, short, lines]; a line of bars starts with |.
const SONGS = {
  holy: {
    t: 'Holy, Holy, Holy',
    by: 'Reginald Heber',
    k: 'G',
    bpm: 84,
    time: '4/4',
    s: [
      [
        'Verse 1',
        'V1',
        [
          '[G]Holy, [Em]holy, [D]ho[G]ly! [C]Lord God Al[G]mighty!',
          '[D]Early in the [G]morning our [A]song shall rise to [D]Thee',
        ],
      ],
      [
        'Verse 2',
        'V2',
        [
          '[G]Holy, [Em]holy, [D]ho[G]ly! [C]All the saints a[G]dore Thee',
          '[D]Casting down their [G]golden crowns a[A]round the glassy [D]sea',
        ],
      ],
    ],
  },
  fount: {
    t: 'Come, Thou Fount',
    by: 'Robert Robinson',
    k: 'G',
    bpm: 76,
    time: '3/4',
    s: [
      [
        'Verse 1',
        'V1',
        ['[G]Come, Thou Fount of [D]every [G]blessing', 'Tune my [C]heart to [D]sing Thy [G]grace'],
      ],
      ['Verse 2', 'V2', ['[G]Here I raise my [D]Ebe[G]nezer', 'Hither [C]by Thy [D]help I’m [G]come']],
    ],
  },
  vision: {
    t: 'Be Thou My Vision',
    by: 'tr. Eleanor Hull',
    k: 'D',
    bpm: 96,
    time: '3/4',
    s: [
      [
        'Verse 1',
        'V1',
        [
          '[D]Be Thou my [G]Vision, O [A]Lord of my [D]heart',
          '[A]Naught be all [G]else to me, [A]save that Thou [D]art',
        ],
      ],
      [
        'Verse 2',
        'V2',
        [
          '[D]Be Thou my [G]Wisdom, and [A]Thou my true [D]Word',
          '[A]I ever [G]with Thee and [A]Thou with me, [D]Lord',
        ],
      ],
    ],
  },
  well: {
    t: 'It Is Well',
    by: 'Horatio Spafford',
    k: 'D',
    bpm: 68,
    time: '4/4',
    s: [
      ['Intro', 'I', ['| D | A/C# | G | D |']],
      [
        'Verse 1',
        'V1',
        [
          'When [D]peace like a [G]river at[A]tendeth my [D]way',
          'When [Bm]sorrows like [E]sea billows [A]roll',
        ],
      ],
      [
        'Chorus',
        'C',
        ['It is [D]well [A]with my [D]soul', 'It is [G]well, it is [D]well [A]with my [D]soul'],
      ],
      [
        'Verse 2',
        'V2',
        [
          'Though [D]Satan should [G]buffet, though [A]trials should [D]come',
          'Let [Bm]this blest as[E]surance con[A]trol',
        ],
      ],
      ['Instrumental', 'In', ['| G | D/F# | Em7 | A |', '| G | A | D | D |']],
      [
        'Verse 3',
        'V3',
        [
          'And [D]Lord, haste the [G]day when my [A]faith shall be [D]sight',
          'The [Bm]clouds be rolled [E]back as a [A]scroll',
        ],
      ],
    ],
  },
  grace: {
    t: 'Amazing Grace',
    by: 'John Newton',
    k: 'G',
    bpm: 72,
    time: '3/4',
    s: [
      [
        'Verse 1',
        'V1',
        ['A[G]mazing [G/B]grace, how [C]sweet the [G]sound', 'That saved a wretch like [D]me'],
      ],
      [
        'Verse 2',
        'V2',
        ['’Twas [G]grace that taught my [C]heart to [G]fear', 'And [Em]grace my [D]fears re[G]lieved'],
      ],
      [
        'Verse 3',
        'V3',
        ['Through [G]many [G/B]dangers, [C]toils and [G]snares', 'I have al[Em]ready [D]come'],
      ],
    ],
  },
};
const SET = [
  ['holy', 'G'],
  ['fount', 'G'],
  ['vision', 'D'],
  ['well', 'B'],
  ['grace', 'B'],
];

function line(l, from, to, o) {
  if (l.startsWith('|'))
    return o.words
      ? ''
      : `<p class="bars">${l
          .split('|')
          .map((c) => (c.trim() ? `<b>${esc(read(c.trim(), from, to, o.num))}</b>` : ''))
          .join('<i>|</i>')}</p>`;
  const parts = l.split(/(?=\[)/).map((p) => /^(?:\[([^\]]+)\])?(.*)$/.exec(p));
  return `<p class="ln">${parts
    .map(
      ([, c, w]) =>
        `<span>${o.words ? '' : `<b>${c ? esc(read(c, from, to, o.num)) : ''}</b>`}${esc(w)}</span>`,
    )
    .join('')}</p>`;
}
const chip = (t, k = '') => `<span class="chip ${k}">${t}</span>`;
const btn = (t, k = '') => `<span class="bt ${k}">${t}</span>`;
const FOLLOW = {
  band: ['on', 'Following the band'],
  song: ['on', 'Following by the song'],
  me: ['me', 'You turn'],
  off: ['off', 'Not following'],
  grace: ['on', 'Following Grace'],
  lead: ['lead', 'You lead the band'],
  none: ['', 'Practice'],
};

/** A musician's chart. s song, k sounding key, capo, num, words, drums, at section that is on, from first section drawn, f who turns */
function chart(o = {}, over = '') {
  o = { s: 'well', k: 'B', f: 'band', from: 0, ...o };
  const g = SONGS[o.s];
  const reads = o.capo ? keyUp(o.k, -o.capo) : (o.read ?? o.k);
  const order = (o.order ?? g.s.map((x) => x[1]).join(' ')).split(' ');
  const [cls, says] = FOLLOW[o.f];
  const secs = g.s
    .map((x, i) => ({ x, i }))
    .slice(o.from, o.from + (o.n ?? 4))
    .map(({ x: [name, tag, lines], i }) => {
      const note = (o.notes ?? []).filter((n) => n[0] === tag);
      return `<section class="${o.at === i ? 'now' : ''}"><h4>${o.label?.[tag] ?? name}${note.map((n) => `<em class="${n[2] ?? ''}">${esc(n[1])}</em>`).join('')}</h4>${
        o.drums
          ? `<p class="bars">${lines[0].startsWith('|') ? '8 bars' : '16 bars'}</p>`
          : lines.map((l) => line(l, g.k, reads, o)).join('')
      }</section>`;
    })
    .join('');
  return `<div class="scr chart ${o.light ? 'light' : ''} ${o.big ? 'big' : ''} ${o.cols ? 'cols' : ''}">
  <header>${btn('Set', 'set')}<div class="tt"><h3>${g.t}</h3><small>${g.by}</small></div>
  <div class="key ${o.kk ?? ''}">${nice(o.k)}<small>${o.keysays ?? (g.k === o.k ? 'key' : `usually ${nice(g.k)}`)}</small></div>
  ${o.capo ? `<div class="key capo">${o.capo}<small>capo, read ${nice(reads)}</small></div>` : ''}${o.read ? `<div class="key capo">${nice(o.read)}<small>you read</small></div>` : ''}
  <div class="bpm ${o.beat ? 'beat' : ''}">${o.bpm ?? g.bpm}<small>${g.time}</small></div>
  <div class="fo ${cls}">${o.says ?? says}</div></header>
  <nav>${order.map((t, i) => `<span class="${o.on === i ? 'on' : ''} ${(o.new ?? []).includes(i) ? 'new' : ''}">${t}</span>`).join('')}${o.out ? `<span class="out">Not in the order: ${o.out}</span>` : ''}</nav>
  <main>${secs}</main>${over}</div>`;
}
/** A PDF: staves, and where sections begin. */
function pdf(o = {}, over = '') {
  const staff = (y, i) =>
    `<g transform="translate(0 ${y})">${[0, 1, 2, 3, 4].map((n) => `<path d="M60 ${n * 9}H940" stroke="#333" stroke-width="1"/>`).join('')}<path d="M60 0V36M280 0V36M500 0V36M720 0V36M940 0V36" stroke="#333" stroke-width="1.5"/>${Array.from(
      { length: 16 },
      (_, n) => {
        const h = [27, 18, 22, 9, 13, 31, 4, 18][(n * 3 + i * 5) % 8];
        return `<g transform="translate(${96 + n * 54} ${h})"><ellipse rx="6.5" ry="4.8" transform="rotate(-20)" fill="${n % 5 === 0 ? '#fff' : '#222'}" stroke="#222" stroke-width="1.6"/><path d="M6 0V-28" stroke="#222" stroke-width="1.6"/></g>`;
      },
    ).join('')}</g>`;
  const marks = o.marks ?? [
    ['Intro', 0],
    ['Verse 1', 1],
    ['Chorus', 3],
  ];
  return `<div class="scr chart light pdf"><header>${btn('Set', 'set')}<div class="tt"><h3>${o.t ?? 'It Is Well'}</h3><small>PDF for piano, page ${o.page ?? 1} of 2</small></div><div class="key ${o.kk ?? ''}">${nice(o.k ?? 'B')}<small>${o.keysays ?? 'PDF in B'}</small></div><div class="fo ${FOLLOW[o.f ?? 'band'][0]}">${o.says ?? FOLLOW[o.f ?? 'band'][1]}</div></header>
  <svg viewBox="0 0 1000 620" role="img" aria-label="A page of music">${[60, 165, 270, 375, 480].map(staff).join('')}${marks.map(([t, r, k]) => `<g transform="translate(16 ${32 + r * 105})"><rect width="${t.length * 11 + 22}" height="28" rx="6" fill="${k === 'bad' ? '#b3261e' : k === 'now' ? '#7a1235' : '#3b6ea8'}"/><text x="11" y="20" fill="#fff" font-size="17" font-weight="700">${t}</text></g>`).join('')}${o.half ? '<path d="M20 325H980" stroke="#7a1235" stroke-width="4" stroke-dasharray="14 10"/>' : ''}</svg>${over}</div>`;
}
/** A page of rows: [left, small line, right, tone]. */
function list(o, over = '') {
  return `<div class="scr list ${o.dark ? 'booth' : ''}"><header><div class="tt"><h3>${o.t}</h3><small>${o.sub ?? ''}</small></div>${o.top ?? ''}</header>${o.head ?? ''}<ul>${o.rows
    .map(
      ([a, b, c, k]) =>
        `<li class="${k ?? ''}"><div><strong>${a}</strong>${b ? `<small>${b}</small>` : ''}</div><span>${c ?? ''}</span></li>`,
    )
    .join('')}</ul>${o.foot ?? ''}${over}</div>`;
}
/** The set on a musician's iPad. st = the answer at the top; m = {song number: mark} */
function set(o = {}, over = '') {
  o = { st: 'Ready · 7:40', tone: 'ok', m: {}, ...o };
  return list(
    {
      t: o.t ?? 'Sunday, January 3',
      sub: o.sub ?? '10:00 · 5 songs · for guitar',
      top: `<div class="ans ${o.tone}">${o.st}</div>`,
      foot: o.foot,
      rows: (o.songs ?? SET).map(([s, k], i) => [
        `${i + 1}. ${SONGS[s].t}`,
        `${SONGS[s].bpm} · ${SONGS[s].time}${o.notes?.[i + 1] ? ` · ${o.notes[i + 1]}` : ''}`,
        `${o.m[i + 1] ? chip(o.m[i + 1][0], o.m[i + 1][1] ?? 'hi') : ''}<b class="k">${nice(k)}</b>`,
        o.m[i + 1]?.[2],
      ]),
    },
    over,
  );
}
/** The plan on the leader's iPad. */
function plan(o = {}, over = '') {
  o = { m: {}, st: 'Being planned', ...o };
  return list(
    {
      t: o.t ?? 'Sunday, January 3',
      sub: o.saved ?? 'Saved',
      top: `${chip(o.st, o.stk ?? '')}${btn(o.act ?? 'Ready for the band', 'go')}`,
      foot: o.foot,
      rows: (o.songs ?? SET).map(([s, k], i) => [
        `${i + 1}. ${SONGS[s].t}`,
        `${SONGS[s].bpm} · ${SONGS[s].time}${o.leads?.[i + 1] ? ` · ${o.leads[i + 1]}` : ''}`,
        `${o.m[i + 1] ? chip(o.m[i + 1][0], o.m[i + 1][1] ?? 'hi') : ''}<b class="k">${nice(k)}${k === SONGS[s].k ? '' : `<small>usually ${nice(SONGS[s].k)}</small>`}</b>`,
        o.m[i + 1]?.[2],
      ]),
    },
    over,
  );
}
/** Booth on the computer: slides of the song, what the band sees, the iPads. */
function booth(o = {}, over = '') {
  o = { at: 1, mode: 'live', ...o };
  const g = SONGS[o.s ?? 'well'];
  const words = (l) => esc(l.replace(/\[[^\]]*\]/g, ''));
  return `<div class="scr booth grid"><header><span class="air ${o.mode}">${o.mode === 'live' ? 'ON AIR' : o.mode === 'reh' ? 'REHEARSAL: the audience sees nothing' : 'Not live'}</span><div class="tt"><h3>${o.t ?? 'Sunday, January 3'}</h3></div>${o.top ?? ''}</header>
  <main>${g.s.map(([n, t, l], i) => `<figure class="${o.at === i ? 'now' : ''} ${l[0].startsWith('|') ? 'band' : ''}"><div>${l[0].startsWith('|') ? 'For the band only' : o.empty && o.at === i ? '' : l.map(words).join('<br>')}</div><figcaption>${t} · ${n}</figcaption></figure>`).join('')}</main>
  <aside><h4>${o.side ?? 'The band’s iPads'}</h4>${(
    o.pads ?? [
      ['Grace, guitar', 'Follows'],
      ['Leah, guitar', 'Follows'],
      ['Sam, keys', 'Follows'],
      ['Ivy, bass', 'Follows'],
      ['Jo, vocals', 'Follows'],
      ['Dan, drums', 'Follows'],
    ]
  )
    .map(([a, b, k]) => `<p class="${k ?? ''}"><strong>${a}</strong><small>${b}</small></p>`)
    .join('')}</aside>${over}</div>`;
}
/** A telephone: what somebody reads or is asked. */
const phone = (t, body, buttons = '') =>
  `<div class="scr desk"><div class="tel"><h3>${t}</h3>${body}${buttons ? `<div class="bs">${buttons}</div>` : ''}</div></div>`;
const chat = (...m) => phone('The band’s chat', m.map((x) => `<p class="msg">${x}</p>`).join(''));
/** The iPad with something other than ordo on it, or nothing. */
const bare = (t, small = '', k = '') => `<div class="scr bare ${k}"><h3>${t}</h3><p>${small}</p></div>`;
const paper = (o = {}) =>
  `<div class="scr desk"><div class="sheet"><small>${o.top ?? 'Printed 8:20 · Guitar · Sunday, January 3'}</small>${chart({ s: 'well', k: 'B', n: 4, light: 1, f: 'none', ...o })}</div></div>`;
const code =
  '<svg class="qr" viewBox="0 0 21 21" shape-rendering="crispEdges" aria-label="A code to scan"><path fill="#fff" d="M0 0h21v21H0z"/>' +
  [
    [1, 1],
    [13, 1],
    [1, 13],
  ]
    .map(
      ([x, y]) =>
        `<path fill="#111" fill-rule="evenodd" d="M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z"/>`,
    )
    .join('') +
  Array.from({ length: 120 }, (_, i) => [((i * 7 + ((i * i) % 5)) % 19) + 1, ((i * 11 + (i % 3)) % 19) + 1])
    .filter(([x, y]) => !((x < 9 && y < 9) || (x > 11 && y < 9) || (x < 9 && y > 11)))
    .map(([x, y]) => `<path fill="#111" d="M${x} ${y}h1v1h-1z"/>`)
    .join('') +
  '</svg>';

/** What is said over a screen: a strip at the bottom, or a question in the middle. */
const say = (t, b = [], k = 'warn') =>
  `<div class="say ${k}"><p>${t}</p>${b.map((x, i) => btn(x, i ? '' : 'go')).join('')}</div>`;
const ask = (t, body = '', b = []) =>
  `<div class="veil"><div class="ask"><h3>${t}</h3>${body}<div class="bs">${b.map((x, i) => btn(x, i ? '' : 'go')).join('')}</div></div></div>`;
const opts = (...x) =>
  `<div class="opts">${x.map((t) => (Array.isArray(t) ? btn(t[0], 'pick') : btn(t))).join('')}</div>`;
const shot = (file, alt, k = '') => ({ shot: file, alt, k });
