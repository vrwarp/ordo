import { W, H, clamp, ease, sheet, ctx, outline, type Ctx } from '../draw.ts';
import type { Frame, Scene } from '../scene.ts';

// First light: numerals as tall as towers, standing on the edge of the world before dawn. Light climbs them from the
// foot. The sun itself stays hidden until the last part of the time, then shows its edge between them; at zero it rises.
export function firstLight(): Scene {
  // The horizon is the engine's own (lights.ts `horizon`): a circle far below the picture.
  const EY = 3.52 * H,
    ER = 2.66 * H,
    TOP = EY - ER;
  const mask = sheet(W, H),
    lit = sheet(W, H),
    rim = sheet(W, H),
    a = sheet(480, 270),
    b = sheet(480, 270);
  const R = H * 0.115;
  // How far the sun is up, -1 hidden to 1 clear of the edge: its rim shows for the last eighth of the time.
  const up = (f: Frame) =>
    f.since > 0 ? -0.62 + 2.1 * ease(f.since / 6500) : -1.12 + 0.5 * ease((f.p - 0.8) / 0.2);
  const radial = (g: Ctx, x: number, y: number, r: number, stops: readonly (readonly [number, string])[]) => {
    const q = g.createRadialGradient(x, y, 0, x, y, r);
    for (const [o, c] of stops) q.addColorStop(o, c);
    g.fillStyle = q;
    g.fillRect(0, 0, W, H);
  };
  const sky = (g: Ctx) => {
    g.beginPath();
    g.rect(0, 0, W, H);
    g.moveTo(W / 2 + ER, EY);
    g.arc(W / 2, EY, ER, 0, 2 * Math.PI);
    g.clip('evenodd');
  };
  return {
    face: 'bebas',
    cell: 0.44,
    colon: 0.24,
    size: 0.6,
    foot: 0.815,
    change: 350,
    wide: 0.86,
    sky: {
      field: 'limb',
      light: 'horizon',
      colors: ['#050817', '#1d3580', '#ffb860'],
      energy: 0.15,
      seed: 5,
      words: 'none',
    },
    light: (p) => ({ sun: 0.5, level: 0.02 + 0.6 * p * p }),
    front(g, f, put) {
      const sx = W / 2,
        sy = TOP - R * up(f),
        seen = clamp((up(f) + 1) / 2),
        day = ease((f.since - 1200) / 6500),
        dawn = f.p ** 1.6;
      const M = ctx(mask);
      M.clearRect(0, 0, W, H);
      M.fillStyle = '#fff';
      put(M, (k, glyph) => k.fill(outline(glyph)));
      // At zero the light takes the numerals from the middle outwards.
      if (f.since > 0) {
        const r = W * 0.85 * ease((f.since - 900) / 4600);
        if (r > 1) {
          M.globalCompositeOperation = 'destination-out';
          radial(M, sx, sy, r, [
            [0, '#000'],
            [0.62, '#000'],
            [1, 'rgba(0,0,0,0)'],
          ]);
          M.globalCompositeOperation = 'source-over';
        }
      }
      // Morning over the night the engine drew.
      if (day > 0) {
        const q = g.createLinearGradient(0, 0, 0, TOP + 40);
        q.addColorStop(0, '#5f8fc4');
        q.addColorStop(0.5, '#c9b9c4');
        q.addColorStop(0.8, '#f9b57e');
        q.addColorStop(1, '#ffcf8e');
        g.save();
        sky(g);
        g.globalAlpha = day * 0.92;
        g.fillStyle = q;
        g.fillRect(0, 0, W, H);
        g.restore();
      }
      g.save();
      g.globalCompositeOperation = 'lighter';
      const warm = (0.05 + 0.3 * dawn + 0.5 * seen) * (1 - 0.85 * day);
      radial(g, sx, TOP, H * (0.45 + 0.5 * dawn + 0.4 * seen), [
        [0, `rgba(255,186,104,${warm})`],
        [0.4, `rgba(205,96,70,${warm * 0.4})`],
        [1, 'rgba(60,40,110,0)'],
      ]);
      // Shafts: the sun's light with the numerals cut out of it, smeared away from the sun. Each round doubles it.
      if (seen > 0) {
        const A = ctx(a),
          B = ctx(b),
          k4 = 0.25;
        A.setTransform(k4, 0, 0, k4, 0, 0);
        A.globalCompositeOperation = 'source-over';
        A.globalAlpha = 1;
        A.fillStyle = '#000';
        A.fillRect(0, 0, W, H);
        radial(A, sx, sy, H * 0.75, [
          [0, 'rgba(255,226,170,1)'],
          [0.16, 'rgba(255,190,110,.75)'],
          [1, 'rgba(120,50,30,0)'],
        ]);
        A.globalCompositeOperation = 'destination-out';
        A.drawImage(mask, 0, 0);
        A.globalCompositeOperation = 'destination-over';
        A.fillStyle = '#000';
        A.fillRect(0, 0, W, H);
        let s = 1.0045,
          from = a,
          to = b;
        const x = sx * k4,
          y = sy * k4;
        for (let i = 0; i < 8; i++) {
          const k = to === a ? A : B;
          k.setTransform(1, 0, 0, 1, 0, 0);
          k.globalCompositeOperation = 'copy';
          k.globalAlpha = 1;
          k.drawImage(from, 0, 0);
          k.globalCompositeOperation = 'source-over';
          k.globalAlpha = 0.5;
          k.setTransform(s, 0, 0, s, x - x * s, y - y * s);
          k.drawImage(from, 0, 0);
          s *= s;
          [from, to] = [to, from];
        }
        g.globalAlpha = clamp(seen * 2.2) * 0.95 * (1 - 0.8 * day);
        g.drawImage(from, 0, 0, W, H);
        g.globalAlpha = 1;
      }
      g.restore();
      // The disc, behind the edge of the world.
      if (seen > 0) {
        g.save();
        sky(g);
        g.globalCompositeOperation = 'lighter';
        radial(g, sx, sy, R * 3, [
          [0, 'rgba(255,236,196,.9)'],
          [0.33, 'rgba(255,196,120,.3)'],
          [1, 'rgba(255,170,90,0)'],
        ]);
        g.globalCompositeOperation = 'source-over';
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(sx, sy, R, 0, 7);
        g.fill();
        g.restore();
      }
      const base = f.base,
        top = f.base - 0.72 * f.px,
        L = ctx(lit),
        p = f.since > 0 ? 1.3 : -0.12 + 1.15 * f.p;
      L.globalCompositeOperation = 'copy';
      L.drawImage(mask, 0, 0);
      L.globalCompositeOperation = 'source-in';
      const q = L.createLinearGradient(0, base, 0, top);
      // From stone in the dark to stone in the sun, over a wide soft edge at the height the light has reached.
      for (let i = 0; i <= 12; i++) {
        const v = ease((p + 0.28 - i / 12) / 0.5),
          c = [
            [116, 130, 172],
            [255, 238, 208],
          ],
          hot = Math.sin(Math.PI * v) * 0.5;
        const m = c[0]!.map((n, j) => n + (c[1]![j]! - n) * v);
        m[0]! += (246 - m[0]!) * hot;
        m[1]! += (176 - m[1]!) * hot * 0.7;
        m[2]! += (128 - m[2]!) * hot * 0.8;
        q.addColorStop(i / 12, `rgb(${m.map(Math.round)})`);
      }
      L.fillStyle = q;
      L.fillRect(0, 0, W, H);
      const E = ctx(rim);
      E.globalCompositeOperation = 'copy';
      E.drawImage(mask, 0, 0);
      E.globalCompositeOperation = 'destination-out';
      E.drawImage(mask, 0, -4);
      E.globalCompositeOperation = 'source-in';
      E.fillStyle = `rgba(255,250,236,${0.35 + 0.6 * dawn})`;
      E.fillRect(0, 0, W, H);
      g.drawImage(lit, 0, 0);
      g.drawImage(rim, 0, 0);
    },
  };
}
