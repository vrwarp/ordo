import { W, H, rng, clamp, ease, type Point } from '../draw.ts';
import type { Scene } from '../scene.ts';

// Count the stars: a night with the shutter left open. The sky turns about the numerals, the one thing that stands
// still. It starts nearly empty; stars come out one by one, slowly, and each leaves a trail as long as it has been there.
export function stars(): Scene {
  const PX = W / 2,
    PY = H * 0.46;
  const nine = (p: readonly Point[]): Point[] => p.map(([x, y]) => [0.5 - x, -0.7 - y]);
  const SIX: Point[] = [
    [0.38, -0.69],
    [0.15, -0.5],
    [0.05, -0.22],
    [0.2, 0],
    [0.42, -0.08],
    [0.45, -0.3],
    [0.25, -0.42],
    [0.05, -0.22],
  ];
  const FIG: Record<string, Point[][]> = {
    0: [
      [
        [0.25, -0.7],
        [0.44, -0.55],
        [0.47, -0.2],
        [0.26, 0],
        [0.06, -0.15],
        [0.03, -0.5],
        [0.25, -0.7],
      ],
    ],
    1: [
      [
        [0.11, -0.55],
        [0.28, -0.7],
        [0.28, -0.32],
        [0.28, 0],
      ],
      [
        [0.12, 0],
        [0.28, 0],
        [0.44, 0],
      ],
    ],
    2: [
      [
        [0.05, -0.53],
        [0.2, -0.69],
        [0.41, -0.63],
        [0.43, -0.43],
        [0.23, -0.2],
        [0.04, 0],
        [0.47, 0],
      ],
    ],
    3: [
      [
        [0.06, -0.62],
        [0.26, -0.7],
        [0.43, -0.54],
        [0.23, -0.38],
        [0.46, -0.2],
        [0.28, 0],
        [0.04, -0.09],
      ],
    ],
    4: [
      [
        [0.35, 0],
        [0.35, -0.2],
        [0.35, -0.7],
        [0.02, -0.2],
        [0.35, -0.2],
        [0.48, -0.2],
      ],
    ],
    5: [
      [
        [0.43, -0.7],
        [0.11, -0.7],
        [0.08, -0.4],
        [0.29, -0.44],
        [0.46, -0.24],
        [0.3, 0],
        [0.05, -0.08],
      ],
    ],
    6: [SIX],
    9: [nine(SIX)],
    7: [
      [
        [0.03, -0.7],
        [0.47, -0.7],
        [0.29, -0.34],
        [0.19, 0],
      ],
    ],
    8: [
      [
        [0.25, -0.38],
        [0.08, -0.54],
        [0.24, -0.7],
        [0.42, -0.55],
        [0.25, -0.38],
        [0.05, -0.17],
        [0.25, 0],
        [0.46, -0.18],
        [0.25, -0.38],
      ],
    ],
    ':': [[[0.12, -0.5]], [[0.12, -0.16]]],
  };
  const glyphs = Object.fromEntries(
    Object.entries(FIG).map(([k, p]) => [k, { w: k === ':' ? 0.24 : 0.5, p }]),
  );
  let sky: ReturnType<typeof make> | undefined;
  const make = (seed: number) => {
    const r = rng(seed + 29);
    return {
      seed,
      s: Array.from({ length: 640 }, (_, i) => {
        const m = r() ** 3.2,
          c = r();
        return {
          born: i < 34 ? -1 : ((i - 34) / 606) ** 0.75 * 0.97,
          d: Math.sqrt(r()) * 1180 + 12,
          a: r() * 6.283,
          m,
          c: c < 0.2 ? '255,214,170' : c < 0.45 ? '176,204,255' : '236,240,255',
        };
      }),
    };
  };
  return {
    glyphs,
    cell: 0.6,
    colon: 0.24,
    size: 0.4,
    cy: 0.46,
    change: 450,
    sky: {
      field: 'fall',
      light: 'lowglow',
      colors: ['#040716', '#152c63', '#86a7dc'],
      energy: 0.1,
      seed: 57,
    },
    light: () => ({ sun: 0.5, level: 0.35 }),
    back(g, f) {
      if (sky?.seed !== f.seed) sky = make(f.seed);
      // A quarter of a degree a second, at most a third of a turn.
      const turn = (Math.PI / 180) * clamp(f.total * 0.25, 18, 115),
        close = ease(f.since / 6500);
      g.lineCap = 'butt';
      for (const s of sky.s) {
        // A star takes a tenth of the time, or two seconds, to come out in full.
        const out = f.since > 0 ? 1 : ease((f.p - s.born) / Math.max(0.1, 2 / f.total));
        if (out <= 0) continue;
        const gone = turn * (f.p - Math.max(0, s.born)),
          head = s.a - gone - (2 * Math.PI - gone) * close,
          x = PX + s.d * Math.cos(head),
          y = PY + s.d * Math.sin(head);
        // Quiet behind the numerals.
        const hush =
          0.22 + 0.78 * ease((Math.hypot((s.d * Math.cos(head)) / 1.9, s.d * Math.sin(head)) - 150) / 230);
        const al = (0.22 + 0.6 * s.m) * (hush + (1 - hush) * close) * out;
        g.strokeStyle = `rgba(${s.c},${al * 0.62})`;
        g.lineWidth = 1.3 + 2.4 * s.m;
        g.beginPath();
        g.arc(PX, PY, s.d, head, s.a);
        g.stroke();
        g.fillStyle = `rgba(${s.c},${Math.min(1, al * 1.5)})`;
        g.beginPath();
        g.arc(x, y, 1.5 + 3 * s.m, 0, 7);
        g.fill();
      }
      // The still point of the sky, where the numerals were.
      if (close > 0) {
        const k = close * close,
          q = g.createRadialGradient(PX, PY, 0, PX, PY, 150);
        q.addColorStop(0, `rgba(255,250,230,${k})`);
        q.addColorStop(0.05, `rgba(255,244,214,${0.8 * k})`);
        q.addColorStop(0.16, `rgba(190,212,255,${0.2 * k})`);
        q.addColorStop(1, 'rgba(120,160,255,0)');
        g.fillStyle = q;
        g.fillRect(PX - 150, PY - 150, 300, 300);
      }
      // The land the camera stands on.
      const r = rng(sky.seed + 5),
        a = r() * 7,
        b = r() * 7,
        y = (x: number) => H * 0.905 + 26 * Math.sin(x / 390 + a) + 9 * Math.sin(x / 131 + b);
      g.fillStyle = '#02040b';
      g.beginPath();
      g.moveTo(0, H);
      for (let x = 0; x <= W; x += 7)
        g.lineTo(
          x,
          y(x) -
            (r() < 0.75 ? 3 + 8 * r() : 14 + 22 * r()) *
              (0.35 + 0.65 * ease(Math.sin(x / 210 + b) * 0.8 + 0.5)),
        );
      g.lineTo(W, H);
      g.fill();
    },
    gone: (since) => ease((since - 500) / 2600),
    // A constellation: always the same for the same numeral, so a change is one figure giving way to the next.
    digit(g, glyph, ch) {
      g.lineCap = g.lineJoin = 'round';
      const lines = () => {
        g.beginPath();
        for (const p of glyph.p!)
          p.forEach(([x, y], i) => {
            if (i) g.lineTo(x, y);
            else g.moveTo(x, y);
          });
        g.stroke();
      };
      g.strokeStyle = 'rgba(120,165,255,.13)';
      g.lineWidth = 0.07;
      lines();
      g.strokeStyle = 'rgba(170,200,255,.25)';
      g.lineWidth = 0.036;
      lines();
      g.strokeStyle = 'rgba(236,243,255,.95)';
      g.lineWidth = 0.0145;
      lines();
      glyph.p!.flat().forEach(([x, y], i) => {
        const s = ch === ':' ? 0.034 : [0.027, 0.02, 0.031, 0.022][i % 4];
        const q = g.createRadialGradient(x, y, 0, x, y, s! * 2.6);
        q.addColorStop(0, 'rgba(255,246,220,.9)');
        q.addColorStop(0.35, 'rgba(255,232,180,.35)');
        q.addColorStop(1, 'rgba(255,220,160,0)');
        g.fillStyle = q;
        g.beginPath();
        g.arc(x, y, s! * 2.6, 0, 7);
        g.fill();
        g.fillStyle = '#fffdf4';
        g.beginPath();
        g.arc(x, y, s!, 0, 7);
        g.fill();
      });
    },
  };
}
