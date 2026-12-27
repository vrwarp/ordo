import {
  W,
  H,
  rng,
  clamp,
  ease,
  lerp,
  blend,
  sheet,
  ctx,
  outline,
  LINES,
  rounded,
  drawLine,
  faceOf,
  type Ctx,
  type Point,
} from '../draw.ts';
import type { Scene } from '../scene.ts';
import { shade, solid } from '../shade.ts';

// Young professionals: the city after work.

// Departures: a split-flap board. A digit changes as those boards change it: a card falls inside its own frame.
export function departures(): Scene {
  const SAY = [
    'DOORS ARE OPEN',
    'COFFEE IS HOT',
    'FIND A SEAT',
    'SAY HELLO TO SOMEONE NEW',
    'PHONES ON SILENT',
    'GLAD YOU MADE IT',
  ];
  const N = 24,
    CW = 62,
    CH = 84,
    GX = (W - N * (CW + 6) + 6) / 2;
  const face = faceOf('barlow');
  const card = (g: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  };
  const letter = (
    g: Ctx,
    ch: string,
    x: number,
    y: number,
    w: number,
    h: number,
    size: number,
    col: string,
  ) => {
    const gl = face[ch];
    if (!gl || ch === ' ') return;
    g.save();
    g.translate(x + w / 2 - (gl.w * size) / 2, y + h / 2 + 0.355 * size);
    g.scale(size, size);
    g.fillStyle = col;
    g.fill(outline(gl));
    g.restore();
  };
  // A flap from `a` to `b` at `t`: the upper half of the old falls, then the lower half of the new lands.
  function flap(
    g: Ctx,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    size: number,
    a: string,
    b: string,
    t: number,
    ink = '#f6f1e4',
    back = '#26272b',
  ) {
    const half = (top: boolean, ch: string, sy: number, shade = 0) => {
      g.save();
      g.beginPath();
      g.rect(x - 2, top ? y : y + h / 2, w + 4, h / 2);
      if (sy === 1) g.clip();
      g.translate(0, y + h / 2);
      g.scale(1, sy);
      g.translate(0, -y - h / 2);
      if (sy !== 1) {
        g.beginPath();
        g.rect(x - 2, top ? y : y + h / 2, w + 4, h / 2);
        g.clip();
      }
      card(g, x, y, w, h, r, back);
      letter(g, ch, x, y, w, h, size, ink);
      const q = g.createLinearGradient(0, y, 0, y + h);
      q.addColorStop(0, 'rgba(255,255,255,.07)');
      q.addColorStop(0.49, 'rgba(255,255,255,0)');
      q.addColorStop(0.5, 'rgba(0,0,0,.28)');
      q.addColorStop(0.75, 'rgba(0,0,0,.05)');
      q.addColorStop(1, 'rgba(0,0,0,.12)');
      g.fillStyle = q;
      g.fillRect(x, y, w, h);
      if (shade) {
        g.fillStyle = `rgba(0,0,0,${shade})`;
        g.fillRect(x, y, w, h);
      }
      g.restore();
    };
    if (t >= 1 || a === b) {
      half(true, b, 1);
      half(false, b, 1);
    } else {
      half(true, b, 1);
      half(false, a, 1);
      t < 0.5
        ? half(true, a, Math.cos(t * Math.PI), t * 0.7)
        : half(false, b, -Math.cos(t * Math.PI), (1 - t) * 0.7);
    }
    g.fillStyle = '#0b0c0e';
    g.fillRect(x - 2, y + h / 2 - Math.max(1, h / 170), w + 4, Math.max(2, h / 85));
  }
  // What the board shows in the end: a sun coming up over the city, one card a dot.
  const TX = 40,
    TY = 20,
    TW = W / TX,
    TH = H / TY;
  const mural = (i: number, j: number) => {
    const x = i + 0.5 - TX / 2,
      y = j + 0.5 - 13.2,
      d = Math.hypot(x, y * 1.12),
      sky = ['#2f5d8c', '#4f86a8', '#8fb3a9', '#f2c879', '#f3a65a', '#ee7f4b'];
    const ROOF = [
        13, 13, 13, 10, 10, 10, 14, 14, 8, 8, 8, 8, 12, 12, 12, 15, 15, 16, 16, 16, 16, 16, 15, 15, 13, 13,
        13, 9, 9, 9, 14, 14, 14, 11, 11, 11, 11, 14, 14, 14,
      ],
      roof = ROOF[i];
    if (i === 9 && j === 7) return '#25345a';
    if (j >= roof!)
      return j > roof! && j < 19 && h01(i * 13 + j * 57) < 0.17
        ? '#f7d774'
        : ROOF.indexOf(roof!) % 2
          ? '#25345a'
          : '#1c2740';
    if (d < 5.4) return '#fff3cf';
    if (d < 7.2) return '#fbd36b';
    if (d < 9.2) return '#f7b04e';
    return sky[Math.min(5, Math.floor((j / 14) * 6 + ((i + j) % 2) * 0.35))];
  };
  return {
    face: 'barlow',
    cell: 0.62,
    colon: 0.24,
    size: 0.45,
    cy: 0.42,
    change: 420,
    front(g, f) {
      g.fillStyle = '#121316';
      g.fillRect(0, 0, W, H);
      for (let y = 26; y < H; y += 54)
        for (let x = 0; x < TX; x++) {
          g.fillStyle = (x + y) % 3 ? '#17181c' : '#191a1e';
          g.fillRect(x * TW + 2, y - 24, TW - 4, 50);
        }
      const top = f.base - 0.71 * f.px - 58,
        h = 0.71 * f.px + 116;
      g.fillStyle = '#0c0d0f';
      g.beginPath();
      g.roundRect(f.x0 - 34, top - 34, f.width + 68, h + 68, 18);
      g.fill();
      for (const q of f.slots) {
        if (q.ch === ':') {
          g.fillStyle = '#f5b82e';
          for (const v of [-0.5, -0.2]) {
            g.beginPath();
            g.roundRect(q.x + q.w / 2 - 20, f.base + v * f.px - 20, 40, 40, 6);
            g.fill();
          }
          continue;
        }
        flap(g, q.x + 9, top, q.w - 18, h, 14, f.px, q.was, q.ch, ease(q.age));
      }
      // The line of words. Cards turn one after another when it changes.
      const n = Math.floor(f.sec / 20),
        into = 20 - (f.p >= 1 ? 0 : f.sec - n * 20),
        pick = (k: number) => {
          const s = SAY[((k % SAY.length) + SAY.length) % SAY.length];
          return s!.padStart(Math.floor((N + s!.length) / 2)).padEnd(N);
        };
      const now = pick(n + f.seed),
        was = pick(n + 1 + f.seed),
        y0 = f.base + 176;
      for (let i = 0; i < N; i++)
        flap(
          g,
          GX + i * (CW + 6),
          y0,
          CW,
          CH,
          5,
          74,
          was[i]!,
          now[i]!,
          f.still ? 1 : clamp((into - 0.8 + (f.part ?? 0) - i * 0.05) / 0.4),
        );
      const total = 60,
        done = f.p * total,
        bw = (N * (CW + 6) - 6 + 4) / total;
      for (let i = 0; i < total; i++)
        flap(
          g,
          GX + i * bw,
          y0 + 116,
          bw - 4,
          34,
          3,
          1,
          ' ',
          ' ',
          1,
          '#000',
          blend('#26272b', '#f5b82e', ease(done - i)),
        );
      if (f.since > 0)
        for (let i = 0; i < TX; i++)
          for (let j = 0; j < TY; j++) {
            const t =
              (f.since - 700 - Math.hypot(i - TX / 2, (j - 8) * 1.3) * 135 - 260 * h01(i * 31 + j * 7)) / 460;
            if (t <= 0) continue;
            const x = i * TW,
              y = j * TH,
              c = mural(i, j),
              sy = t < 0.5 ? Math.cos(t * Math.PI) : t < 1 ? -Math.cos(t * Math.PI) : 1;
            g.fillStyle = '#0c0d0f';
            g.fillRect(x, y, TW, TH);
            g.fillStyle = (t < 0.5 ? '#2a2b30' : c)!;
            g.fillRect(x + 1.5, y + TH / 2 - (TH / 2 - 1.5) * sy, TW - 3, (TH - 3) * sy);
            if (t >= 0.5) {
              g.fillStyle = 'rgba(0,0,0,.13)';
              g.fillRect(x + 1.5, y + TH / 2, TW - 3, (TH / 2 - 1.5) * sy);
              g.fillStyle = 'rgba(0,0,0,.4)';
              g.fillRect(x, y + TH / 2 - 1, TW, 2);
            }
          }
    },
  };
}
const h01 = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

// After hours: an office block at night. The numerals are lit windows; round them people go home, one light at a time.
type Window = { i: number; j: number; on: boolean; off: number; kind: number; tone: number; sky: number };
export function afterHours(): Scene {
  const CW = 48,
    CH = 58,
    COLS = 40,
    ROWS = 19;
  const DOT: Record<string, string> = {
    0: '01110100011000110001100011000101110',
    1: '00100011000010000100001000010001110',
    2: '01110100010000100110010001000011111',
    3: '11110000010000101110000010000111110',
    4: '00010001100101010010111110001000010',
    5: '11111100001111000001000011000101110',
    6: '01110100001000011110100011000101110',
    7: '11111000010001000100010000100001000',
    8: '01110100011000101110100011000101110',
    9: '01110100011000101111000010000101110',
  };
  let made: ReturnType<typeof build> | undefined;
  const TOP = -16,
    FIRST = 4;
  function build(seed: number) {
    const r = rng(seed + 71),
      wins = [],
      c = sheet(),
      g = ctx(c);
    g.fillStyle = '#1b2036';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i <= COLS; i++) {
      g.fillStyle = i % 4 ? 'rgba(255,255,255,.025)' : 'rgba(255,255,255,.06)';
      g.fillRect(i * CW - 3, 0, 6, H);
    }
    for (let j = 0; j < ROWS; j++) {
      g.fillStyle = 'rgba(0,0,0,.25)';
      g.fillRect(0, TOP + j * CH - 4, W, 7);
      g.fillStyle = 'rgba(255,255,255,.05)';
      g.fillRect(0, TOP + j * CH + 3, W, 2);
    }
    for (let j = 0; j < ROWS; j++)
      for (let i = 0; i < COLS; i++)
        wins.push({
          i,
          j,
          on: r() < 0.36,
          off: 0.03 + 0.93 * r() ** 0.8,
          kind: Math.floor(r() * 7),
          tone: r(),
          sky: r(),
        });
    return { seed, wall: c, wins };
  }
  function pane(g: Ctx, x: number, y: number, w: Window) {
    g.fillStyle = blend('#263154', '#33406b', w.sky);
    g.fillRect(x + 7, y + 8, CW - 14, CH - 16);
    g.fillStyle = 'rgba(150,175,230,.08)';
    g.beginPath();
    g.moveTo(x + 7, y + 30);
    g.lineTo(x + 28, y + 8);
    g.lineTo(x + 36, y + 8);
    g.lineTo(x + 7, y + 40);
    g.fill();
  }
  function room(g: Ctx, x: number, y: number, w: Window, a: number) {
    g.save();
    g.globalAlpha *= a;
    g.beginPath();
    g.rect(x + 7, y + 8, CW - 14, CH - 16);
    g.clip();
    g.fillStyle = blend('#7d7a62', '#8a6a4a', w.tone);
    g.fillRect(x, y, CW, CH);
    g.fillStyle = 'rgba(255,240,190,.28)';
    g.fillRect(x, y + 8, CW, 9);
    g.fillStyle = 'rgba(20,22,40,.62)';
    if (w.kind === 0) {
      g.beginPath();
      g.arc(x + 23, y + 29, 5, 0, 7);
      g.fill();
      g.beginPath();
      g.ellipse(x + 23, y + 47, 10, 13, 0, 0, 7);
      g.fill();
    } else if (w.kind === 1) for (let k = 0; k < 6; k++) g.fillRect(x, y + 10 + k * 4, CW, 2);
    else if (w.kind === 2) {
      g.fillRect(x + 7, y + 41, CW, 3);
      g.fillRect(x + 16, y + 31, 15, 10);
    } else if (w.kind === 3) {
      g.fillRect(x + 28, y + 38, 6, 12);
      for (const k of [-0.7, 0, 0.7]) {
        g.beginPath();
        g.ellipse(x + 31 + k * 8, y + 31, 4, 9, k, 0, 7);
        g.fill();
      }
    }
    g.restore();
  }
  function bright(g: Ctx, x: number, y: number, a: number) {
    g.globalAlpha = a;
    g.fillStyle = '#ffdf94';
    g.fillRect(x + 5, y + 6, CW - 10, CH - 12);
    g.fillStyle = '#fff3cd';
    g.fillRect(x + 5, y + 6, CW - 10, 15);
    g.fillStyle = 'rgba(120,70,20,.28)';
    g.fillRect(x + CW / 2 - 1.5, y + 6, 3, CH - 12);
    g.globalAlpha = 1;
  }
  // The street, one floor below the picture: a long table behind a lit window, and somebody still coming in.
  function street(g: Ctx, t: number, seed: number) {
    const y = H,
      r = rng(seed + 5);
    g.fillStyle = '#141829';
    g.fillRect(0, y - 30, W, H + 40);
    g.fillStyle = '#c9553d';
    g.fillRect(180, y + 210, 1230, 60);
    for (let i = 0; i < 21; i++) {
      g.fillStyle = i % 2 ? '#f3e6cb' : '#c9553d';
      g.beginPath();
      g.moveTo(180 + i * 58.6, y + 262);
      g.lineTo(238.6 + i * 58.6, y + 262);
      g.lineTo(238.6 + i * 58.6, y + 292);
      g.arc(209.3 + i * 58.6, y + 292, 29.3, 0, Math.PI);
      g.fill();
    }
    const q = g.createLinearGradient(0, y + 260, 0, y + 850);
    q.addColorStop(0, '#ffcf7a');
    q.addColorStop(1, '#f0a050');
    g.globalCompositeOperation = 'destination-over';
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = q;
    g.fillRect(220, y + 325, 1150, 500);
    g.fillStyle = 'rgba(150,80,30,.2)';
    for (let i = 0; i < 5; i++) g.fillRect(300 + i * 215, y + 380, 130, 90);
    for (let i = 0; i < 6; i++) {
      const x = 330 + i * 188;
      g.strokeStyle = '#5a3018';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x, y + 325);
      g.lineTo(x, y + 420);
      g.stroke();
      g.fillStyle = '#7a3a20';
      g.beginPath();
      g.arc(x, y + 446, 28, Math.PI, 0);
      g.fill();
      g.fillStyle = '#fffbe6';
      g.beginPath();
      g.arc(x, y + 448, 13, 0, 7);
      g.fill();
      const u = g.createRadialGradient(x, y + 450, 0, x, y + 450, 170);
      u.addColorStop(0, 'rgba(255,250,215,.55)');
      u.addColorStop(1, 'rgba(255,240,190,0)');
      g.fillStyle = u;
      g.fillRect(x - 170, y + 325, 340, 420);
    }
    const skin = ['#5b2f1c', '#8a5030', '#c98a5c', '#e8b78c'],
      wear = ['#2f5d8c', '#c9553d', '#31705c', '#f3e6cb', '#6a3f78', '#e0a030', '#23304f'];
    for (let i = 0; i < 12; i++) {
      const x = 285 + i * 92,
        lean = 4 * Math.sin(t * 0.9 + i * 2.1),
        s = skin[Math.floor(r() * 4)],
        up = 8 * r();
      g.fillStyle = wear[Math.floor(r() * 7)]!;
      g.beginPath();
      g.roundRect(x - 33, y + 610 - up, 66, 130, 30);
      g.fill();
      g.fillStyle = s!;
      g.beginPath();
      g.arc(x + lean, y + 578 - up, 27, 0, 7);
      g.fill();
      g.fillStyle = r() < 0.5 ? '#2a1a14' : '#54301c';
      g.beginPath();
      g.arc(x + lean, y + 571 - up, 28, Math.PI * 0.95, Math.PI * 2.05);
      g.fill();
    }
    g.fillStyle = '#8a4a28';
    g.fillRect(250, y + 690, 1090, 24);
    g.fillStyle = '#6d3820';
    g.fillRect(250, y + 714, 1090, 111);
    for (let i = 0; i < 13; i++) {
      g.fillStyle = i % 3 ? '#fff6e0' : '#d8e6e0';
      g.beginPath();
      g.ellipse(300 + i * 84, y + 690, 25, 6, 0, 0, 7);
      g.fill();
      if (i % 2) {
        g.fillStyle = '#b9432f';
        g.fillRect(338 + i * 84, y + 658, 10, 32);
      }
    }
    g.strokeStyle = '#1b2036';
    g.lineWidth = 12;
    g.strokeRect(220, y + 325, 1150, 500);
    g.lineWidth = 7;
    for (const x of [508, 795, 1082]) {
      g.beginPath();
      g.moveTo(x, y + 325);
      g.lineTo(x, y + 825);
      g.stroke();
    }
    g.fillStyle = '#ffd98c';
    g.fillRect(1460, y + 330, 190, 560);
    g.fillStyle = '#c9553d';
    g.beginPath();
    g.moveTo(1650, y + 330);
    g.lineTo(1730, y + 300);
    g.lineTo(1730, y + 930);
    g.lineTo(1650, y + 890);
    g.fill();
    g.fillStyle = '#26304c';
    g.beginPath();
    g.roundRect(1515, y + 610, 76, 190, 30);
    g.fill();
    g.fillRect(1524, y + 780, 26, 110);
    g.fillRect(1558, y + 780, 26, 110);
    g.fillStyle = '#8a5030';
    g.beginPath();
    g.arc(1553, y + 575, 29, 0, 7);
    g.fill();
    g.fillStyle = '#0f1322';
    g.fillRect(0, y + 890, W, 200);
    for (const [x, w] of [
      [220, 1150],
      [1460, 190],
    ]) {
      const u = g.createLinearGradient(0, y + 890, 0, y + 1060);
      u.addColorStop(0, 'rgba(255,196,110,.5)');
      u.addColorStop(1, 'rgba(255,190,100,0)');
      g.fillStyle = u;
      g.beginPath();
      g.moveTo(x!, y + 890);
      g.lineTo(x! + w!, y + 890);
      g.lineTo(x! + w! + 60, y + 1080);
      g.lineTo(x! - 60, y + 1080);
      g.fill();
    }
    g.strokeStyle = 'rgba(255,230,180,.35)';
    g.lineWidth = 2.5;
    g.beginPath();
    for (let k = 0; k < 4; k++) {
      g.moveTo(k * 480, y + 120);
      g.quadraticCurveTo(k * 480 + 240, y + 190, k * 480 + 480, y + 120);
    }
    g.stroke();
    for (let k = 0; k < 40; k++) {
      const u = (k % 10) / 10,
        x = Math.floor(k / 10) * 480 + u * 480,
        yy = y + 120 + 140 * u * (1 - u) + 8;
      g.fillStyle = 'rgba(255,214,130,.22)';
      g.beginPath();
      g.arc(x, yy, 17, 0, 7);
      g.fill();
      g.fillStyle = '#fff0c0';
      g.beginPath();
      g.arc(x, yy, 6, 0, 7);
      g.fill();
    }
  }
  return {
    glyphs: Object.fromEntries([...'0123456789:'].map((c) => [c, { w: c === ':' ? 1 : 5 }])),
    cell: 6,
    colon: 2,
    px: CW,
    change: 300,
    base: TOP + (FIRST + 8) * CH,
    front(g, f) {
      if (made?.seed !== f.seed) made = build(f.seed);
      const pan = ease((f.since - 2600) / 4200) * H;
      g.save();
      g.translate(0, -pan);
      g.drawImage(made.wall, 0, 0);
      const X0 = f.x0 / CW,
        lit = new Map();
      for (const q of f.slots) {
        const c0 = (q.x - f.x0) / CW,
          put = (ch: string, a: number) => {
            const dots = DOT[ch];
            if (ch === ':') {
              for (const j of [2, 4]) lit.set(`${c0 + 0.5},${j}`, [c0 + 0.5, j, 1]);
              return;
            }
            for (let k = 0; dots && k < 35; k++)
              if (dots[k] === '1') {
                const key = `${c0 + 0.5 + (k % 5)},${Math.floor(k / 5)}`;
                lit.set(key, [
                  c0 + 0.5 + (k % 5),
                  Math.floor(k / 5),
                  Math.max(a, lit.get(key)?.[2] ?? 0) + (lit.has(key) ? 1 : 0),
                ]);
              }
          };
        if (q.age < 1 && q.was !== q.ch) put(q.was, 1 - ease(q.age));
        put(q.ch, q.was === q.ch ? 1 : ease(q.age));
      }
      const shift = X0 - Math.floor(X0);
      g.save();
      g.translate((shift - 0.5) * CW, 0);
      for (const w of made.wins) {
        const x = w.i * CW,
          y = TOP + w.j * CH;
        pane(g, x, y, w);
        const near = w.j >= FIRST && w.j < FIRST + 9 && x > f.x0 - CW && x < f.x0 + f.width + CW;
        if (w.on && !near) {
          const a = 1 - ease((f.p - w.off) * f.total * 1.6);
          if (a > 0) room(g, x, y, w, a);
        }
      }
      g.restore();
      for (const [c, j, a] of lit.values()) {
        const out = f.since > 0 ? 1 - ease((f.since - 500 - c * 55) / 260) : 1;
        if (out > 0) bright(g, f.x0 + c * CW, TOP + (FIRST + 1 + j) * CH, Math.min(1, a) * out);
      }
      if (pan > 0) street(g, f.t, f.seed);
      g.restore();
    },
  };
}

// Line map: the numerals are part of the map. Trains leave the edges when the time starts and all come in together.
export function lineMap(): Scene {
  const HUB: Point = [W / 2, 905],
    COL = ['#e5352b', '#0a64c8', '#f2a900', '#00915a', '#8a3fa0', '#e0569b'];
  const ROUTES: Point[][] = [
    [
      [-40, 150],
      [430, 150],
      [500, 80],
      [1240, 80],
      [1330, 170],
      [1790, 170],
      [1850, 230],
      [1850, 720],
      [1665, 905],
      HUB,
    ],
    [
      [1960, 90],
      [1500, 90],
      [1420, 170],
      [610, 170],
      [530, 90],
      [180, 90],
      [70, 200],
      [70, 700],
      [275, 905],
      HUB,
    ],
    [[-40, 820], [240, 820], [330, 730], [785, 730], HUB],
    [[1960, 820], [1640, 820], [1550, 730], [1135, 730], HUB],
    [[340, 1120], [340, 1070], [430, 980], [885, 980], HUB],
    [[1580, 1120], [1580, 1070], [1490, 980], [1035, 980], HUB],
  ];
  const walk = (pts: readonly Point[]) => {
    const seg: [from: number, length: number, a: Point, b: Point][] = [];
    let L = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
      seg.push([L, d, pts[i - 1]!, pts[i]!]);
      L += d;
    }
    return {
      L,
      at: (s: number): [number, number, number] => {
        s = clamp(s, 0, L);
        const q = seg.find((k) => s <= k[0] + k[1]) ?? seg[seg.length - 1],
          u = (s - q![0]) / q![1];
        return [
          lerp(q![2][0], q![3][0], u),
          lerp(q![2][1], q![3][1], u),
          Math.atan2(q![3][1] - q![2][1], q![3][0] - q![2][0]),
        ];
      },
    };
  };
  const ways = ROUTES.map(walk);
  return {
    glyphs: LINES,
    cell: 0.66,
    colon: 0.26,
    size: 0.36,
    cy: 0.42,
    change: 300,
    front(g, f, put) {
      const flip = f.seed % 2 === 0,
        col = COL.map((_, i) => COL[(i + f.seed - 1) % 6]!),
        end = f.since > 0;
      g.fillStyle = '#f6f4ec';
      g.fillRect(0, 0, W, H);
      g.save();
      if (flip) {
        g.translate(W, 0);
        g.scale(-1, 1);
      }
      g.strokeStyle = '#d3e6ee';
      g.lineWidth = 96;
      g.lineJoin = g.lineCap = 'round';
      rounded(
        g,
        [
          [-80, 560],
          [250, 560],
          [420, 730],
          [640, 950],
          [1100, 950],
          [1300, 750],
          [1980, 750],
        ].map(([x, y]): Point => [x!, y! + 70]),
        90,
      );
      g.stroke();
      ROUTES.forEach((r, i) => {
        const w = ways[i],
          s = w!.L * clamp(f.p),
          full = w!.L + 60;
        g.lineCap = 'butt';
        g.lineWidth = 20;
        g.setLineDash([]);
        g.strokeStyle = blend(col[i]!, '#f6f4ec', 0.76);
        rounded(g, r, 46);
        g.stroke();
        g.setLineDash([s, full * 2]);
        g.strokeStyle = col[i]!;
        rounded(g, r, 46);
        g.stroke();
        g.setLineDash([]);
        for (let d = 170; d < w!.L - 130; d += 215 + ((i * 53) % 60)) {
          const [x, y] = w!.at(d);
          g.fillStyle = '#f6f4ec';
          g.strokeStyle = d <= s ? '#1c2536' : '#b9bcc0';
          g.lineWidth = 6;
          g.beginPath();
          g.arc(x, y, 12, 0, 7);
          g.fill();
          g.stroke();
        }
      });
      ROUTES.forEach((_r, i) => {
        const [x, y, a] = ways[i]!.at(ways[i]!.L * clamp(f.p));
        if (end) return;
        g.save();
        g.translate(x, y);
        g.rotate(a);
        g.fillStyle = '#1c2536';
        g.beginPath();
        g.roundRect(-44, -17, 88, 34, 15);
        g.fill();
        g.fillStyle = '#ffe9a8';
        for (const k of [-26, -8, 10]) g.fillRect(k, -7, 12, 14);
        g.restore();
      });
      g.restore();
      // At zero the lines spread from the station until they are the whole picture.
      const rings = (from: number) => {
        for (let k = 0; k < 7; k++) {
          const R = from - k * 175;
          if (R > 0) {
            g.fillStyle = (k === 6 ? '#f6f4ec' : col[k % 6])!;
            g.beginPath();
            g.arc(...HUB, R, 0, 7);
            g.fill();
            g.strokeStyle = '#f6f4ec';
            g.lineWidth = 14;
            g.stroke();
          }
        }
      };
      const leave = ease((f.since - 700) / 1800);
      if (leave < 1)
        put(g, (k, glyph) => {
          k.lineCap = k.lineJoin = 'round';
          k.strokeStyle = k.fillStyle = '#1c2536';
          k.lineWidth = 0.112;
          if (leave > 0) {
            k.setLineDash([2.6 * (1 - leave), 9]);
          }
          drawLine(k, glyph, 0.13);
          k.setLineDash([]);
          if (glyph.lines && !leave)
            for (const [p, c] of glyph.lines)
              if (!c)
                for (const e of [p[0]!, p[p.length - 1]!]) {
                  k.fillStyle = '#f6f4ec';
                  k.beginPath();
                  k.arc(...e, 0.032, 0, 7);
                  k.fill();
                }
        });
      if (end) rings(Math.max(0, 1345 * ease((f.since - 900) / 5200)));
      const beat = end ? 1 + 0.16 * Math.exp(-f.since / 900) * Math.sin(f.since / 130) : 1;
      g.fillStyle = '#f6f4ec';
      g.strokeStyle = '#1c2536';
      g.lineWidth = 15;
      g.beginPath();
      g.arc(...HUB, 46 * beat, 0, 7);
      g.fill();
      g.stroke();
    },
  };
}

// Cold brew: milk going into coffee, keeping clear of the numerals. A slow, liquid shader.
export function coldBrew(): Scene {
  return {
    face: 'outfit',
    cell: 0.69,
    colon: 0.31,
    size: 0.42,
    cy: 0.5,
    change: 350,
    front(g, f, put) {
      shade(
        g,
        'brew',
        `
vec3 pic(vec2 uv,vec2 p){
  float e=ss(.4,7.5,E),t=T*.045,a=0.;
  float an=e*2.4*exp(-dot(p,p)*2.2);p=mat2(cos(an),-sin(an),sin(an),cos(an))*p;
  vec2 q=vec2(fb(p*1.9+S+vec2(0,t)),fb(p*1.9+S+5.2-vec2(t*.7,0)));
  vec2 r=vec2(fb(p*2.1+3.4*q+vec2(1.7,9.2)+t*.6),fb(p*2.1+3.4*q+vec2(8.3,2.8)-t*.5));
  vec2 w=uv+(r-.5)*vec2(.5,.8)*e;a=soft(w,6.5)*.75+soft(w,5.)*.5;
  float n=fb(p*1.8+3.6*r),reach=mix(-.02,1.22,pow(P,.8));
  float fall=reach-(.5-p.y)+(r.y-.5)*1.1-abs(p.x-.12)*.5*(1.-P);
  float milk=ss(-.05,.5,fall)*ss(.47,.70,n+.03*P);
  float thin=ss(-.25,.5,fall)*ss(.3,.62,length(q)*.75);
  milk*=1.-.92*ss(.03,.42,a)*(1.-e);thin*=1.-.75*ss(.03,.42,a)*(1.-e);
  vec3 c=mix(vec3(.055,.024,.016),vec3(.17,.08,.045),n);
  c=mix(c,vec3(.50,.29,.17),thin*.75);c=mix(c,vec3(.95,.86,.74),milk);c+=.1*(r.x-.5)*milk;
  float d=mk(w)*(1.-ss(.35,.85,e));
  c=mix(c,vec3(.99,.95,.88),d);
  vec3 latte=mix(vec3(.70,.47,.30),vec3(.86,.68,.50),ss(.3,.7,n));
  return mix(c,latte,ss(.35,1.,e));
}`,
        f,
        solid(put),
        { color: '#170b07', ink: '#fdf2e0' },
      );
    },
  };
}
