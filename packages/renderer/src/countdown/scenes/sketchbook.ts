import {
  W,
  H,
  rng,
  clamp,
  ease,
  sheet,
  ctx,
  outline,
  type Ctx,
  type Glyph,
  type Point,
  type Random,
} from '../draw.ts';
import type { Frame, Scene } from '../scene.ts';

// Sketchbook: a bare page. The numerals are lettered between two ruled pencil lines, and under them a landscape is
// drawn, stroke by stroke, that is finished when the time is. Nothing drawn is ever moved or taken back.
type Height = (x: number) => number;
type Inside = (x: number, y: number) => boolean;
/** A pencil stroke, where on the way of the whole drawing it begins and how long it is. */
type Stroke = { pts: Point[]; w: number; a: number; from: number; len: number };
type Tree = { x: number; s: number; y: number; pine: boolean; front: boolean; own: Stroke[]; inside: Inside };
type Layer = { c: OffscreenCanvas; n: number; to: number };
type Made = {
  seed: number;
  paper: OffscreenCanvas;
  strokes: Stroke[];
  length: number;
  paint: OffscreenCanvas;
  from: Point;
  layer: Layer | null;
};
export function sketchbook(): Scene {
  function paper(seed: number) {
    const c = sheet();
    const g = ctx(c),
      r = rng(seed + 3);
    g.fillStyle = '#f3efe4';
    g.fillRect(0, 0, W, H);
    const im = g.getImageData(0, 0, W, H),
      d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (r() - 0.5) * 11;
      d[i]! += n;
      d[i + 1]! += n;
      d[i + 2]! += n * 0.9;
    }
    g.putImageData(im, 0, 0);
    // Fibres in the paper, and the page a little darker towards its edges.
    for (let i = 0; i < 520; i++) {
      const x = r() * W,
        y = r() * H,
        a = r() * 7,
        l = 8 + r() * 26;
      g.strokeStyle = r() < 0.5 ? 'rgba(120,100,70,.09)' : 'rgba(255,255,255,.35)';
      g.lineWidth = 0.8 + r();
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(
        x + l * Math.cos(a),
        y + l * Math.sin(a),
        x + l * Math.cos(a + 0.7),
        y + l * Math.sin(a + 0.7),
      );
      g.stroke();
    }
    const v = g.createRadialGradient(W / 2, H * 0.45, H * 0.5, W / 2, H / 2, W * 0.62);
    v.addColorStop(0, 'rgba(120,95,55,0)');
    v.addColorStop(1, 'rgba(120,95,55,.13)');
    g.fillStyle = v;
    g.fillRect(0, 0, W, H);
    return c;
  }

  // The landscape as a list of strokes in the order a person would draw them. What is near is worked out first, so
  // that what is far can stop where something stands in front of it.
  function landscape(seed: number): Omit<Made, 'seed' | 'paper' | 'layer'> {
    const r = rng(seed + 11),
      out: Stroke[] = [],
      solid: Inside[] = [];
    const wave = (n: number, amp: number, f: number) => {
      const k = Array.from({ length: n }, (_, i) => [r() * 7, f * (1 + i * 0.9), amp / (1 + i)]);
      return (x: number) => k.reduce((s, [a, q, m]) => s + m! * Math.sin((x / W) * q! * 6.28 + a!), 0);
    };
    const n1 = wave(3, 15, 0.7),
      n2 = wave(3, 22, 1.1),
      jag = wave(5, 34, 1.7);
    const near = (x: number) => 985 + n1(x),
      mid = (x: number) => 880 + n2(x);
    const far = (x: number) => 778 + jag(x) - 18 * Math.abs(Math.sin(x / 97 + n1(x) / 9));
    const free = (x: number, y: number) => !solid.some((s) => s(x, y));
    // A stroke with a hand's unsteadiness, cut where something stands before it.
    const put = (list: Stroke[], pts: readonly Point[], w = 2.2, a = 0.7, test = free) => {
      const p = r() * 9;
      let run: Point[] = [];
      const end = () => {
        if (run.length > 1) list.push({ pts: run, w, a, from: 0, len: 0 });
        run = [];
      };
      pts.forEach(([x, y]) => {
        const q: Point = [x + 1.1 * Math.sin(y / 17 + p), y + 1.3 * Math.sin(x / 23 + p)];
        test(x, y) ? run.push(q) : end();
      });
      end();
    };
    const line = (x1: number, y1: number, x2: number, y2: number, n = 6): Point[] =>
      Array.from({ length: n + 1 }, (_, i) => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]);
    const along = (f: Height, x1: number, x2: number, s = 14) => {
      const o: Point[] = [];
      for (let x = x1; x <= x2; x += s) o.push([x, f(x)]);
      return o;
    };
    const ORDER = ['hills', 'path', 'chapel', 'trees', 'far', 'shade', 'grass', 'birds'] as const;
    const L = Object.fromEntries(ORDER.map((k) => [k, [] as Stroke[]])) as Record<
      (typeof ORDER)[number],
      Stroke[]
    >;

    const cx = W * (r() < 0.5 ? 0.24 + r() * 0.1 : 0.66 + r() * 0.1),
      cy = mid(cx) + 5;
    // Trees: round ones as one looping scribble, pines as a zigzag that widens downwards.
    const spots: Tree[] = [];
    for (let i = 0; i < 60 && spots.length < 12; i++) {
      const front = spots.length < 4,
        x = 50 + r() * (W - 100),
        s = front ? 0.95 + r() * 0.35 : 0.5 + r() * 0.25;
      if (Math.abs(x - cx) < 130 || spots.some((t) => Math.abs(t.x - x) < 62 * (s + t.s))) continue;
      if (front && Math.abs(x - W / 2) < 330) continue;
      spots.push({
        x,
        s,
        y: (front ? near : mid)(x) + 4,
        pine: r() < 0.5,
        front,
        own: [],
        inside: () => false,
      });
    }
    for (const t of spots) {
      const h = 128 * t.s,
        own: Stroke[] = [];
      const inside = t.pine
        ? (x: number, y: number) =>
            y < t.y - 0.1 * h &&
            y > t.y - h * 1.12 &&
            Math.abs(x - t.x) < 0.3 * h * ((y - t.y + h * 1.12) / h)
        : (x: number, y: number) =>
            ((x - t.x) / (0.42 * h)) ** 2 + ((y - t.y + 0.72 * h) / (0.4 * h)) ** 2 < 1;
      const any = (x: number, y: number) => free(x, y);
      if (t.pine) {
        const z: Point[] = [];
        let k = 0;
        for (let y = t.y - h * 1.12; y < t.y - 0.1 * h; y += h * 0.045) {
          const w = 0.3 * h * ((y - t.y + h * 1.12) / h);
          z.push([t.x + (k++ % 2 ? w : -w) * (0.75 + 0.35 * r()), y + (r() - 0.3) * 5]);
        }
        put(own, z, 2.3, 0.75, any);
        put(own, line(t.x, t.y - h * 0.1, t.x, t.y, 3), 3.4, 0.75, any);
      } else {
        put(own, line(t.x - 3, t.y - h * 0.36, t.x - 5, t.y, 4), 2.4, 0.75, any);
        put(own, line(t.x + 4, t.y - h * 0.36, t.x + 6, t.y, 4), 2.4, 0.75, any);
        const z: Point[] = [];
        for (let a = 0; a < 6.6; a += 0.12)
          z.push([
            t.x + h * (0.38 * Math.cos(a) + 0.05 * Math.cos(a * 9)),
            t.y - h * (0.72 + 0.35 * Math.sin(a) + 0.05 * Math.sin(a * 9)),
          ]);
        put(own, z, 2.2, 0.75, any);
        for (let i = 0; i < 9; i++) {
          const u = -0.05 + i * 0.045;
          put(
            own,
            line(
              t.x + h * (u - 0.02),
              t.y - h * (0.5 + 0.02 * i + 0.1 * r()),
              t.x + h * (u + 0.09),
              t.y - h * (0.68 + 0.1 * r()),
              4,
            ),
            1.8,
            0.6,
            (x, y) => any(x, y) && inside(x, y),
          );
        }
      }
      t.own = own;
      t.inside = inside;
      if (t.front) solid.push(inside);
    }
    // The near rise hides what is behind it.
    const front = spots.filter((t) => t.front),
      back = spots.filter((t) => !t.front);
    for (const t of front) L.trees.push(...t.own);
    put(L.hills, along(near, -10, W + 10), 2.8, 0.75, () => true);
    solid.push((x: number, y: number) => y > near(x));
    back.forEach((t) => {
      solid.push(t.inside);
      L.trees.push(...t.own);
    });
    // A chapel, with a path to its door.
    const b = 58,
      rect: Point[] = [
        [cx - b, cy],
        [cx - b, cy - 52],
        [cx + b * 0.55, cy - 52],
        [cx + b * 0.55, cy],
      ];
    const seg = (a: Point, c: Point, w = 2.4) => put(L.chapel, line(...a, ...c, 7), w, 0.8);
    seg(rect[0]!, rect[1]!);
    seg(rect[2]!, rect[3]!);
    seg(rect[0]!, rect[3]!);
    seg([cx - b - 8, cy - 50], [cx - b + 16, cy - 90]);
    seg([cx - b + 16, cy - 90], [cx + b * 0.55, cy - 90]);
    seg([cx - b - 8, cy - 50], [cx + b * 0.55, cy - 50]);
    const tx = cx + b * 0.55,
      tw = 34;
    seg([tx, cy], [tx, cy - 112]);
    seg([tx + tw, cy], [tx + tw, cy - 112]);
    seg([tx, cy], [tx + tw, cy]);
    seg([tx - 4, cy - 110], [tx + tw / 2, cy - 168]);
    seg([tx + tw + 4, cy - 110], [tx + tw / 2, cy - 168]);
    seg([tx - 4, cy - 110], [tx + tw + 4, cy - 110]);
    seg([tx + tw / 2, cy - 168], [tx + tw / 2, cy - 194], 2.6);
    seg([tx + tw / 2 - 8, cy - 184], [tx + tw / 2 + 8, cy - 184], 2.6);
    for (const wx of [cx - 38, cx - 12]) {
      seg([wx, cy - 14], [wx, cy - 34], 2);
      seg([wx, cy - 34], [wx + 6, cy - 40], 2);
      seg([wx + 6, cy - 40], [wx + 12, cy - 34], 2);
      seg([wx + 12, cy - 34], [wx + 12, cy - 14], 2);
    }
    seg([tx + 10, cy], [tx + 10, cy - 24], 2.2);
    seg([tx + 24, cy], [tx + 24, cy - 24], 2.2);
    seg([tx + 10, cy - 24], [tx + 17, cy - 32], 2.2);
    seg([tx + 17, cy - 32], [tx + 24, cy - 24], 2.2);
    for (let i = 0; i < 9; i++) seg([cx - b + 12 + i * 9, cy - 56], [cx - b + 24 + i * 8.4, cy - 86], 1.5);
    solid.push(
      (x: number, y: number) =>
        y < cy &&
        ((x > cx - b && x < tx && y > cy - 90) ||
          (x >= tx && x < tx + tw && y > cy - 112) ||
          (Math.abs(x - tx - tw / 2) < 20 * ((y - cy + 168) / 56) && y > cy - 168 && y <= cy - 110)),
    );
    const px = tx + 17,
      py = cy,
      ex = W / 2 + (cx < W / 2 ? 90 : -90);
    for (const side of [-1, 1]) {
      const o: Point[] = [];
      for (let u = 0; u <= 1.001; u += 0.04) {
        const y = py + (H + 10 - py) * u;
        const x = px + (ex - px) * ease(u) + 46 * Math.sin(u * 7) * (1 - u);
        o.push([x + side * (6 + 66 * u * u), y]);
      }
      put(L.path, o, 2.3, 0.7, () => true);
    }
    put(L.hills, along(mid, -10, W + 10), 2.4, 0.7);
    solid.push((x: number, y: number) => y > mid(x));
    put(L.far, along(far, -10, W + 10, 8), 2, 0.55);
    // Shading: slopes turned from the light, always the same way across.
    for (let x = 0; x < W; x += 9 + r() * 8) {
      const s = far(x + 16) - far(x - 16);
      if (s > 3)
        put(
          L.shade,
          line(x, far(x) + 4, x - 16 - r() * 12, far(x) + 26 + s * 1.7 + r() * 20, 5),
          1.5,
          0.42,
          (a, c) => free(a, c) && c > far(a),
        );
    }
    const behindNear = (x: number, y: number) =>
      y < near(x) && !front.some((t) => t.inside(x, y)) && !back.some((t) => t.inside(x, y));
    for (let x = 0; x < W; x += 13 + r() * 12) {
      const y = mid(x) + 10 + r() * 60;
      if (Math.abs(x - px) > 80)
        put(L.shade, line(x, y, x + 24 + r() * 34, y - 3 + n2(x + 30) * 0.15, 3), 1.5, 0.4, behindNear);
    }
    for (let i = 0; i < 90; i++) {
      const x = r() * W,
        y = near(x) + 16 + r() * (H - near(x) - 10);
      if (Math.abs(x - ex) < 130) continue;
      for (let k = -1; k < 2; k++)
        put(L.grass, line(x + k * 5, y, x + k * 11, y - 13 - r() * 11, 2), 1.8, 0.6, () => true);
    }
    const bx = W * (cx < W / 2 ? 0.7 : 0.2);
    for (let i = 0; i < 6; i++) {
      const x = bx + i * 38 + r() * 20,
        y = 690 + r() * 44,
        s = 9 + r() * 6;
      put(
        L.birds,
        [
          [x - s, y - s * 0.4],
          [x - s * 0.5, y - s * 0.7],
          [x, y],
          [x + s * 0.5, y - s * 0.7],
          [x + s, y - s * 0.35],
        ],
        2,
        0.75,
        () => true,
      );
    }
    for (const k of ORDER) out.push(...L[k]);
    let at = 0;
    for (const s of out) {
      s.from = at;
      s.len =
        14 + s.pts.slice(1).reduce((n, q, i) => n + Math.hypot(q[0] - s.pts[i]![0], q[1] - s.pts[i]![1]), 0);
      at += s.len;
    }
    // Where the paint goes at zero: sky, hills, trees, roof. Watercolour, so it is thin and does not keep to the lines.
    const c = sheet();
    const g = ctx(c),
      blob = (x: number, y: number, rx: number, ry: number, col: string, n = 3) => {
        for (let i = 0; i < n; i++) {
          const q = [r() * 7, r() * 7, r() * 7];
          g.fillStyle = col;
          g.beginPath();
          for (let t = 0; t < 6.3; t += 0.12) {
            const k =
              1 +
              0.1 * Math.sin(t * 3 + q[0]!) +
              0.07 * Math.sin(t * 5 + q[1]!) +
              0.04 * Math.sin(t * 11 + q[2]!);
            g.lineTo(x + rx * k * Math.cos(t), y + ry * k * Math.sin(t));
          }
          g.fill();
        }
      };
    const land = (f: Height, to: Height, cols: readonly string[]) => {
      const q = g.createLinearGradient(0, 0, W, 0);
      for (const [i, k] of cols.entries()) q.addColorStop(i / (cols.length - 1), k);
      g.fillStyle = q;
      for (const d of [0, 7]) {
        g.beginPath();
        g.moveTo(0, H);
        for (let x = 0; x <= W; x += 12) g.lineTo(x, f(x) + d + 3 * Math.sin(x / 31 + d));
        for (let x = W; x >= 0; x -= 12) g.lineTo(x, to(x));
        g.fill();
      }
    };
    const sunX = cx < W / 2 ? W * 0.74 : W * 0.26,
      dawn = g.createRadialGradient(sunX, 560, 40, sunX, 560, 1250);
    dawn.addColorStop(0, 'rgba(255,205,120,.75)');
    dawn.addColorStop(0.3, 'rgba(250,178,140,.42)');
    dawn.addColorStop(0.65, 'rgba(140,184,214,.45)');
    dawn.addColorStop(1, 'rgba(96,152,200,.55)');
    g.fillStyle = dawn;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(W, 0);
    for (let x = W; x >= 0; x -= 12) g.lineTo(x, far(x));
    g.fill();
    for (let i = 0; i < 7; i++) {
      g.globalCompositeOperation = 'destination-out';
      blob(r() * W, 90 + r() * 330, 130 + r() * 170, 24 + r() * 34, 'rgba(0,0,0,.2)', 3);
      g.globalCompositeOperation = 'source-over';
    }
    g.fillStyle = 'rgba(255,178,70,.5)';
    for (const [d, q] of [
      [0, 62],
      [4, 57],
    ]) {
      g.beginPath();
      g.ellipse(sunX + d!, 560 - d!, q!, q! * 0.97, 0.4, 0, 7);
      g.fill();
    }
    land(far, mid, ['rgba(120,140,190,.34)', 'rgba(150,140,180,.3)', 'rgba(110,146,186,.34)']);
    land(mid, near, ['rgba(150,178,96,.42)', 'rgba(196,190,96,.38)', 'rgba(126,168,104,.42)']);
    land(near, () => H, ['rgba(96,146,84,.42)', 'rgba(140,164,80,.4)', 'rgba(84,136,92,.44)']);
    for (const t of spots) {
      const h = 128 * t.s;
      blob(
        t.x + 4,
        t.y - (t.pine ? 0.5 : 0.7) * h,
        (t.pine ? 0.2 : 0.4) * h,
        (t.pine ? 0.5 : 0.36) * h,
        t.pine ? 'rgba(40,104,84,.3)' : r() < 0.3 ? 'rgba(222,140,60,.3)' : 'rgba(92,142,60,.3)',
      );
    }
    g.fillStyle = 'rgba(196,84,54,.5)';
    g.fillRect(cx - b, cy - 91, b * 1.6, 41);
    g.beginPath();
    g.moveTo(tx - 4, cy - 110);
    g.lineTo(tx + tw / 2, cy - 168);
    g.lineTo(tx + tw + 4, cy - 110);
    g.fill();
    g.fillStyle = 'rgba(255,248,228,.75)';
    g.fillRect(cx - b, cy - 50, b * 1.55, 50);
    g.fillRect(tx, cy - 110, tw, 110);
    return { strokes: out, length: at, paint: c, from: [tx + 17, cy - 60] };
  }
  const wet = sheet(W / 2, H / 2);
  // The paint runs outwards from the chapel, with an uneven wet edge.
  function paintOn(g: Ctx, m: Made, share: number) {
    if (share <= 0) return;
    const k = ctx(wet);
    k.setTransform(0.5, 0, 0, 0.5, 0, 0);
    k.globalCompositeOperation = 'copy';
    k.drawImage(m.paint, 0, 0);
    if (share < 1) {
      k.globalCompositeOperation = 'destination-in';
      k.beginPath();
      const R = 2150 * share;
      for (let t = 0; t < 6.3; t += 0.04) {
        const q =
          R * (1 + 0.09 * Math.sin(t * 5 + 1) + 0.05 * Math.sin(t * 13) + 0.025 * Math.sin(t * 29 + 2));
        k.lineTo(m.from[0] + q * Math.cos(t), m.from[1] + q * Math.sin(t));
      }
      k.fill();
    }
    g.globalCompositeOperation = 'multiply';
    g.drawImage(wet, 0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
  }
  // The numerals' own strokes let go of the page and fly off as birds. Where each starts and when it leaves is chance
  // that can be repeated; where it is follows from the time since zero.
  function flock(g: Ctx, f: Frame, glyphs: { glyph: Glyph; x0: number }[]) {
    const r = rng(f.seed + 77),
      hit = ctx(sheet(1, 1));
    g.strokeStyle = '#2b2926';
    g.lineCap = g.lineJoin = 'round';
    for (const { glyph, x0 } of glyphs) {
      const shape = outline(glyph);
      for (let i = 0, n = 0; i < 400 && n < 46; i++) {
        const x = r() * glyph.w,
          y = -0.71 * r(),
          go = r(),
          way = r(),
          size = r(),
          beat = r() * 6;
        if (!hit.isPointInPath(shape, x, y)) continue;
        n++;
        const X = x0 + x * f.px,
          Y = f.base + y * f.px,
          t = (f.since - 500 - 2600 * (0.55 * (X / W) + 0.45 * go)) / 1000;
        if (t > 7) continue;
        const e = Math.max(0, t),
          open = ease(e / 0.5),
          s = (15 + 13 * size) * (1 - 0.075 * e);
        const bx = X + e * e * (26 + 34 * way) + 46 * Math.sin(e * 1.3 + beat) * open,
          by = Y - e * (46 + 40 * size) - e * e * (8 + 13 * way);
        if (bx > W + 40 || by < -40 || s < 2) continue;
        // On the page a slanting stroke; in the air two wings.
        const flap = (0.2 + 0.5 * Math.sin(e * 11 + beat)) * open;
        const w1 = [-s * (0.58 + 0.42 * open), s * (0.8 * (1 - open)) - s * flap],
          w2 = [s * (0.58 + 0.42 * open), -s * (0.8 * (1 - open)) - s * flap];
        g.lineWidth = 4.2 - 0.3 * e;
        g.globalAlpha = 0.9;
        g.beginPath();
        g.moveTo(bx + w1[0]!, by + w1[1]!);
        g.quadraticCurveTo(bx + w1[0]! * 0.45, by + w1[1]! * 0.5 - s * 0.32 * open, bx, by);
        g.quadraticCurveTo(bx + w2[0]! * 0.45, by + w2[1]! * 0.5 - s * 0.32 * open, bx + w2[0]!, by + w2[1]!);
        g.stroke();
      }
    }
    g.globalAlpha = 1;
  }
  function pencil(g: Ctx, s: Stroke, share: number) {
    const n = Math.max(2, Math.ceil(s.pts.length * share));
    g.strokeStyle = `rgba(62,58,54,${s.a})`;
    g.lineWidth = s.w;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    s.pts.slice(0, n).forEach(([x, y], i) => {
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    g.stroke();
  }

  function hatch(
    g: Ctx,
    r: Random,
    w: number,
    angle: number,
    gap: number,
    width: number,
    share: number,
    dark: (x: number) => number,
  ) {
    const ca = Math.cos(angle),
      sa = Math.sin(angle);
    for (let v = -0.9; v < -0.9 + 1.8 * share; v += gap * (0.7 + 0.6 * r())) {
      const f = r(),
        h = r(),
        k = r();
      let u = -0.9 + r() * 0.1;
      while (u < 0.9) {
        const len = 0.06 + 0.2 * r(),
          mx = w / 2 + (u + len / 2) * ca - v * sa,
          my = -0.35 + (u + len / 2) * sa + v * ca;
        if (r() < dark(mx)) {
          g.globalAlpha = 0.6 + 0.4 * r();
          g.lineWidth = width * (0.55 + 0.9 * f) * (0.7 + 0.6 * r());
          const bend = (h - 0.5) * 0.014,
            e = v + (k - 0.5) * 0.012;
          g.beginPath();
          g.moveTo(w / 2 + u * ca - v * sa, -0.35 + u * sa + v * ca);
          g.quadraticCurveTo(
            mx - bend * sa,
            my + bend * ca,
            w / 2 + (u + len) * ca - e * sa,
            -0.35 + (u + len) * sa + e * ca,
          );
          g.stroke();
        }
        u += len + 0.012 * r();
      }
    }
    g.globalAlpha = 1;
  }

  let made: Made | undefined;
  return {
    face: 'abril',
    cell: 0.68,
    colon: 0.3,
    size: 0.4,
    cy: 0.35,
    change: 260,
    back(g, f) {
      if (made?.seed !== f.seed)
        made = { seed: f.seed, paper: paper(f.seed), ...landscape(f.seed), layer: null };
      g.drawImage(made.paper, 0, 0);
      paintOn(g, made, ease((f.since - 1500) / 8000));
      const to = made.length * clamp(f.p);
      let L = f.still ? null : made.layer;
      if (!L || L.to > to + 1) {
        L = { c: sheet(), n: 0, to: 0 };
        if (!f.still) made.layer = L;
      }
      const k = ctx(L.c);
      while (L.n < made.strokes.length && made.strokes[L.n]!.from + made.strokes[L.n]!.len <= to)
        pencil(k, made.strokes[L.n++]!, 1);
      L.to = to;
      g.drawImage(L.c, 0, 0);
      const s = made.strokes[L.n];
      if (s && to > s.from) pencil(g, s, (to - s.from) / s.len);
      // The ruled lines the numerals stand between; they run on past them.
      g.strokeStyle = `rgba(70,64,58,${0.26 * (1 - ease(f.since / 2500))})`;
      g.lineWidth = 1.6;
      for (const [y, a] of [
        [f.base + 3, 2],
        [f.base - 0.711 * f.px - 3, -3],
      ]) {
        g.beginPath();
        g.moveTo(f.x0 - 110, y! + a!);
        g.quadraticCurveTo(W / 2, y! - a!, f.x0 + f.width + 120, y! + a! * 0.6);
        g.stroke();
      }
    },
    gone: (since) => ease((since - 300) / 2600),
    digit(g, glyph, _ch, id, age) {
      const r = rng(id),
        w = glyph.w,
        shape = outline(glyph, r, 0.0028);
      g.strokeStyle = '#2b2926';
      g.lineCap = g.lineJoin = 'round';
      g.save();
      g.clip(shape);
      const side = (x: number) => clamp(0.5 + (x / w - 0.5) * 1.1);
      hatch(g, r, w, -0.95, 0.0155, 0.0095, age, (x: number) => 0.62 + 0.38 * side(x));
      hatch(g, r, w, -0.66, 0.02, 0.008, age, (x: number) => 0.15 + 0.7 * side(x));
      g.restore();
      g.lineWidth = 0.0105;
      g.stroke(shape);
      g.globalAlpha = 0.5;
      g.lineWidth = 0.006;
      g.stroke(outline(glyph, rng(id + 1), 0.0052));
      g.globalAlpha = 1;
    },
    over(g, f) {
      if (f.since > 0) {
        flock(g, f, f.placed);
        return;
      }
      // The two small strokes of the first hand-drawn timer: this is the part that is alive.
      const x = f.x0 + f.width,
        y = f.base - 0.76 * f.px;
      g.strokeStyle = '#2b2926';
      g.lineWidth = 5;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x - 4, y + 2);
      g.quadraticCurveTo(x - 12, y - 16, x - 17, y - 38);
      g.moveTo(x + 14, y + 12);
      g.quadraticCurveTo(x + 28, y - 2, x + 46, y - 14);
      g.stroke();
    },
  };
}
