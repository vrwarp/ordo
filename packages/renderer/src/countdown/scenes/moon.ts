import { W, H, rng, ease, sheet, ctx, outline, type Point } from '../draw.ts';
import type { Scene } from '../scene.ts';

// Moon on the water, as a print: flat ink, and a sea made of the very lines that run through the numerals. The moon
// crosses once; the lines swell where its light falls.
export function moon(): Scene {
  const SEA = H * 0.735,
    PALE = '#f3ead2';
  let grain: OffscreenCanvas | undefined;
  // Neighbouring lines (`y` one row apart) are nearly alike, so they run side by side and never cross.
  const wave = (x: number, y: number, t: number) =>
    7 * Math.sin(x / 61 + y * 0.42 + t * 0.35) + 4 * Math.sin(x / 27 - y * 0.3 - t * 0.5);
  return {
    face: 'spartan',
    cell: 0.66,
    colon: 0.32,
    size: 0.44,
    cy: 0.475,
    change: 350,
    back(g, f) {
      const q = g.createLinearGradient(0, 0, 0, SEA);
      q.addColorStop(0, '#0f2147');
      q.addColorStop(0.55, '#1c3a6b');
      q.addColorStop(1, '#3f6690');
      g.fillStyle = q;
      g.fillRect(0, 0, W, SEA);
      const u = f.p,
        set = ease(f.since / 7500),
        mx = W * (0.07 + 0.86 * u - 0.43 * set),
        my = H * (0.2 - 0.085 * Math.sin(Math.PI * u) + 0.2 * set),
        R = H * (0.062 + 0.075 * set);
      // The sky pressed lighter round the moon, in flat steps as a printer would.
      for (const [k, a] of [
        [3.6, 0.05],
        [2.5, 0.06],
        [1.65, 0.08],
      ]) {
        g.fillStyle = `rgba(243,234,210,${a})`;
        g.beginPath();
        g.arc(mx, my, R * k!, 0, 7);
        g.fill();
      }
      g.fillStyle = PALE;
      g.beginPath();
      g.arc(mx, my, R, 0, 7);
      g.fill();
      // Two long clouds, cut with the same tool; the moon goes behind them.
      const r = rng(f.seed + 41);
      g.fillStyle = '#1a3563';
      for (let i = 0; i < 3; i++) {
        const cx = W * (((0.2 + i * 0.31 + r() * 0.1 + f.t * 0.00045) % 1.3) - 0.15),
          cy = H * (0.115 + 0.075 * r()),
          l = 190 + 150 * r();
        for (const [dx, dy, s] of [
          [0, 0, 1],
          [l * 0.35, 13, 0.7],
          [-l * 0.3, 15, 0.55],
        ]) {
          g.beginPath();
          g.moveTo(cx + dx! - l * s!, cy + dy!);
          g.quadraticCurveTo(cx + dx!, cy + dy! - 11, cx + dx! + l * s!, cy + dy!);
          g.quadraticCurveTo(cx + dx!, cy + dy! + 9, cx + dx! - l * s!, cy + dy!);
          g.fill();
        }
      }
      g.fillStyle = '#0d1f40';
      g.fillRect(0, SEA, W, H - SEA);
      g.fillStyle = PALE;
      for (let i = 0, y = SEA + 5; y < H + 20; i++) {
        const near = (y - SEA) / (H - SEA),
          spread = (60 + 250 * near) * (1 + 1.1 * set),
          A = 0.35 + 1.1 * near;
        const top: Point[] = [],
          low = [];
        for (let x = -10; x <= W + 10; x += 12) {
          const n =
            0.55 +
            0.45 *
              Math.sin(x / (38 + 30 * near) + i * 2.4 + f.t * 0.6) *
              Math.sin(x / 97 + i * 1.3 - f.t * 0.25);
          // The rings the numerals leave where they went in, going out to both sides and dying away.
          const q = Math.abs(x - W / 2) - (f.since - 3000) * 0.3,
            ring =
              f.since > 3000 ? Math.exp(-((q / 210) ** 2)) * (1 - ease((f.since - 3000) / 4200)) * 0.8 : 0;
          const shine = Math.max(Math.exp(-(((x - mx) / spread) ** 2)), ring) * n;
          const th = 0.7 + 1.1 * near + shine * (3.5 + 10 * near),
            Y = y + A * wave(x, i, f.t);
          top.push([x, Y - th / 2]);
          low.push([x, Y + th / 2]);
        }
        g.globalAlpha = 0.5 + 0.5 * near;
        g.beginPath();
        top.forEach(([x, Y], k) => {
          if (k) g.lineTo(x, Y);
          else g.moveTo(x, Y);
        });
        low.reverse().forEach(([x, Y]) => {
          g.lineTo(x!, Y!);
        });
        g.fill();
        y += 9 + 17 * near;
      }
      g.globalAlpha = 1;
    },
    front(g, f, put) {
      g.save();
      // At zero they go straight down behind the edge of the sea.
      const down = f.since > 0 ? (SEA - f.base + 0.8 * f.px) * ease(f.since / 4600) : 0;
      if (down) {
        g.beginPath();
        g.rect(0, 0, W, SEA);
        g.clip();
        g.translate(0, down);
      }
      if (f.since < 4600)
        put(g, (k, glyph, s) => {
          const shape = outline(glyph),
            o = 1 / f.px;
          k.fillStyle = '#0d1f40';
          k.fill(shape);
          k.save();
          k.clip(shape);
          k.strokeStyle = PALE;
          k.lineCap = 'butt';
          const ox = s.x + (s.w - glyph.w) / 2;
          for (let y = 0.02, i = 0; y > -0.74; y -= 0.031, i++) {
            k.lineWidth = 0.0145;
            k.beginPath();
            for (let x = -0.02; x <= glyph.w + 0.02; x += 0.018) {
              const Y = y + 1.05 * o * wave((x + ox) * f.px, i, f.t);
              x < -0.01 ? k.moveTo(x, Y) : k.lineTo(x, Y);
            }
            k.stroke();
          }
          k.restore();
          k.strokeStyle = PALE;
          k.lineJoin = 'round';
          k.lineWidth = 0.0125;
          k.stroke(shape);
        });
      g.restore();
      if (!grain) {
        grain = sheet(256, 256);
        const k = ctx(grain),
          im = k.createImageData(256, 256),
          r = rng(8);
        for (let i = 0; i < im.data.length; i += 4) {
          const v = r() < 0.5 ? 0 : 255;
          im.data[i] = im.data[i + 1] = im.data[i + 2] = v;
          im.data[i + 3] = r() * 15;
        }
        k.putImageData(im, 0, 0);
      }
      g.fillStyle = g.createPattern(grain, 'repeat')!;
      g.fillRect(0, 0, W, H);
    },
  };
}
