import { W, H, clamp, ease, lerp, outline, LINES, type Point } from '../draw.ts';
import type { Scene } from '../scene.ts';
import { shade, solid } from '../shade.ts';

// Minimalist: one object, two colours, one movement each.

// Tide line: one edge rises through the numerals, which are light where it is dark and dark where it is light.
export function tide(): Scene {
  return {
    face: 'outfit',
    cell: 0.69,
    colon: 0.31,
    size: 0.4,
    cy: 0.5,
    change: 300,
    front(g, f, put) {
      const [A, B] = (
        [
          ['#efe9dc', '#163a4a'],
          ['#f2e6df', '#7a2e2a'],
          ['#e9ece4', '#29473a'],
        ] as const
      )[(f.seed - 1) % 3]!;
      const flat = ease((f.since - 900) / 2600),
        wide = ease((f.since - 2600) / 2400),
        settle = ease((f.since - 4600) / 3000),
        y = lerp(H * (1 - f.p), H * 0.5, settle);
      const mid = f.base - 0.355 * f.px;
      const numerals = (c: string) => {
        if (wide >= 1) return;
        g.save();
        g.translate(0, mid);
        g.scale(1, Math.max(0.004, 1 - flat));
        g.translate(0, -mid);
        g.fillStyle = c;
        put(g, (k, gl) => k.fill(outline(gl)));
        g.restore();
      };
      g.fillStyle = A;
      g.fillRect(0, 0, W, H);
      numerals(B);
      g.save();
      g.beginPath();
      g.rect(0, y, W, H);
      g.clip();
      g.fillStyle = B;
      g.fillRect(0, y, W, H - y);
      numerals(A);
      g.restore();
      if (flat > 0.98) {
        const half = lerp(f.width / 2, W / 2, wide);
        g.fillStyle = A;
        g.fillRect(W / 2 - half, mid - 2, half * 2, 4);
      }
    },
  };
}

// White on white: numerals of paper, and the shadow they throw as the light goes over, like a sundial.
export function paper(): Scene {
  return {
    face: 'archivo',
    cell: 0.72,
    colon: 0.37,
    size: 0.42,
    cy: 0.5,
    change: 450,
    front(g, f, put) {
      shade(
        g,
        'paper',
        `
vec3 pic(vec2 uv,vec2 p){
  float up=1.-ss(.5,3.4,E),e=ss(3.,7.,E),a=mix(2.75,.39,P);vec2 L=vec2(cos(a),sin(a));
  float len=(.030+.135*pow(abs(cos(a)),1.5))*up,sh=0.,j=h2(gl_FragCoord.xy);
  for(int i=0;i<44;i++){float k=(float(i)+j)/44.;vec2 q=uv+L*k*len*vec2(R.y/R.x,1.);sh=max(sh,ss(.3,.7,textureLod(M,q,k*3.2).r)*(1.-.55*k));}
  float m=mk(uv)*ss(0.,.12,up),grain=fb(p*95.)*.5+fb(p*vec2(28.,34.)+4.)*.5-.5;
  float page=.865+.05*dot(p,L)+.022*grain;
  float c=page*(1.-.60*sh*(1.-m)*ss(0.,.1,up));
  float d=soft(uv+L*.0016,1.)-soft(uv-L*.0016,1.);
  c=mix(c,.965+.012*grain,m);c-=d*.20*ss(0.,.15,up);
  // the folds
  float fx=p.x,fy=p.y-.13,s=(fx<0.?1.:-1.)*.030+(fy<0.?-1.:1.)*.026;
  c+=e*(s*exp(-min(abs(fx),abs(fy))*1.3)+.055*exp(-abs(fx)*340.)+.055*exp(-abs(fy)*340.)-.085*exp(-abs(fx+.0035)*420.)-.085*exp(-abs(fy-.0035)*420.));
  vec3 warm=mix(vec3(1.02,.985,.93),vec3(1.,.995,.985),ss(0.,.5,P)*ss(1.,.5,P));
  return c*mix(vec3(.88,.92,1.),warm,clamp(c*1.25,0.,1.));
}`,
        f,
        solid(put),
        { color: '#dedbd5', ink: '#8b8782' },
      );
    },
  };
}

// Two dots: the upper dot of the colon comes down to the lower one.
export function dots(): Scene {
  return {
    face: 'jost',
    cell: 0.62,
    colon: 0.4,
    size: 0.34,
    cy: 0.5,
    change: 300,
    front(g, f, put) {
      const [paper, ink, red] = (
        [
          ['#f4f1ea', '#1b1b1b', '#e2401f'],
          ['#eef0ee', '#15202b', '#2447d8'],
          ['#f5efe4', '#221d18', '#e09a00'],
        ] as const
      )[(f.seed - 1) % 3]!;
      g.fillStyle = paper;
      g.fillRect(0, 0, W, H);
      const colons = f.slots.filter((s) => s.ch === ':'),
        R = 0.062 * f.px,
        last = colons[colons.length - 1],
        out = ease((f.since - 700) / 1500);
      g.save();
      g.globalAlpha = 1 - out;
      g.fillStyle = ink;
      put(g, (k, gl) => {
        if (gl !== f.glyph(':')) k.fill(outline(gl));
      });
      g.restore();
      const low = f.base - R,
        high = f.base - 0.71 * f.px + R,
        y = lerp(high, low - 2 * R, f.p),
        join = ease(f.since / 700),
        grow = clamp((f.since - 2300) / 4200) ** 2.4;
      for (const c of colons) {
        const own = c === last,
          x = lerp(c.x + c.w / 2, own ? W / 2 : c.x + c.w / 2, ease((f.since - 1100) / 1500)),
          a = own ? 1 : 1 - out,
          yy = lerp(low, H / 2, own ? ease((f.since - 1100) / 1500) : 0);
        g.globalAlpha = a;
        g.fillStyle = red;
        if (!join) {
          for (const v of [y, low]) {
            g.beginPath();
            g.arc(c.x + c.w / 2, v, R, 0, 7);
            g.fill();
          }
        } else {
          g.beginPath();
          g.ellipse(
            x,
            yy - R * (1 - join),
            R * (1 + 0.12 * Math.sin(join * Math.PI)),
            R * lerp(2, 1, join),
            0,
            0,
            7,
          );
          g.fill();
          g.beginPath();
          g.arc(x, yy, R * 1.12 + (own ? grow * 1160 : 0), 0, 7);
          g.fill();
        }
        g.globalAlpha = 1;
      }
    },
  };
}

// One line: every numeral is one length of thread. A change bends it, and at zero all of it is one straight line.
export function line(): Scene {
  const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number): Point[] =>
    Array.from({ length: 41 }, (_, i) => {
      const a = ((from + ((to - from) * i) / 40) * Math.PI) / 180;
      return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
    });
  const six = [
    ...Array.from({ length: 24 }, (_, i): Point => {
      const t = i / 24,
        u = 1 - t;
      return [
        u * u * u * 0.37 + 3 * u * u * t * 0.2 + 3 * u * t * t * 0.045 + t * t * t * 0.045,
        -(u * u * u * 0.7 + 3 * u * u * t * 0.58 + 3 * u * t * t * 0.4 + t * t * t * 0.215),
      ];
    }),
    ...arc(0.25, -0.215, 0.205, 0.215, 180, -180),
  ];
  const SHAPE: Record<string, Point[]> = {
    0: arc(0.25, -0.35, 0.21, 0.35, -90, 270),
    1: [
      [0.1, -0.56],
      [0.28, -0.7],
      [0.28, 0],
    ],
    2: [...arc(0.25, -0.5, 0.195, 0.2, -165, 32), [0.05, 0], [0.46, 0]],
    3: [...arc(0.24, -0.535, 0.175, 0.165, -160, 90), ...arc(0.24, -0.185, 0.21, 0.185, -90, 155)],
    4: [
      [0.37, 0],
      [0.37, -0.7],
      [0.03, -0.2],
      [0.49, -0.2],
    ],
    5: [[0.42, -0.7], [0.12, -0.7], [0.09, -0.36], ...arc(0.24, -0.225, 0.215, 0.225, -138, 150)],
    6: six,
    7: [
      [0.04, -0.7],
      [0.46, -0.7],
      [0.19, 0],
    ],
    8: [...arc(0.25, -0.185, 0.21, 0.185, -90, 270), ...arc(0.25, -0.54, 0.175, 0.16, 90, -270)],
    9: six.map(([x, y]) => [0.5 - x!, -0.7 - y!]),
  };
  const N = 160,
    made: Record<string, Point[]> = {};
  function way(ch: string) {
    if (made[ch]) return made[ch];
    const f = SHAPE[ch]!,
      at = [0],
      out: Point[] = [];
    for (let i = 1; i < f.length; i++)
      at.push(at[i - 1]! + Math.hypot(f[i]![0] - f[i - 1]![0], f[i]![1] - f[i - 1]![1]));
    for (let n = 0, i = 1; n < N; n++) {
      const s = (at[at.length - 1]! * n) / (N - 1);
      while (i < at.length - 1 && at[i]! < s) i++;
      const u = (s - at[i - 1]!) / (at[i]! - at[i - 1]! || 1);
      out.push([lerp(f[i - 1]![0], f[i]![0], u), lerp(f[i - 1]![1], f[i]![1], u)]);
    }
    return (made[ch] = out);
  }
  return {
    glyphs: LINES,
    cell: 0.66,
    colon: 0.3,
    size: 0.42,
    cy: 0.5,
    change: 420,
    front(g, f) {
      const [ground, pale, hue] = (
        [
          ['#1b1f21', '#f4efe3', '#ff7a59'],
          ['#f4f1ea', '#1d2124', '#d8432b'],
          ['#1d2a3a', '#f0f3f4', '#ffc24a'],
        ] as const
      )[(f.seed - 1) % 3]!;
      g.fillStyle = ground;
      g.fillRect(0, 0, W, H);
      const pull = ease((f.since - 600) / 2300),
        digits = f.slots.filter((s) => SHAPE[s.ch]),
        n = digits.length * N + 1,
        ring = Math.max(0, f.since - 2500) / 1000,
        amp = 46 * Math.exp(-ring * 0.75) * ease(ring / 0.12);
      const to = (x: number, y: number, i: number): Point => {
        if (!pull) return [x, y];
        const X = lerp(x, -60 + ((W + 120) * i) / n, pull);
        return [
          X,
          lerp(y, H / 2, pull) +
            amp * Math.sin((X / W) * Math.PI) * Math.cos(ring * 17) +
            amp * 0.35 * Math.sin((X / W) * 3 * Math.PI) * Math.cos(ring * 41),
        ];
      };
      const strands = digits.map((s, d) => {
        const b = way(s.ch),
          a = s.was !== s.ch && s.was !== ':' && s.age < 1 ? way(s.was) : b,
          k = ease(s.age),
          ox = s.x + (s.w - 0.5 * f.px) / 2;
        return b.map((q, i) =>
          to(ox + lerp(a[i]![0]!, q[0]!, k) * f.px, f.base + lerp(a[i]![1]!, q[1]!, k) * f.px, d * N + i + 1),
        );
      });
      g.lineWidth = lerp(0.094 * f.px, 9, pull);
      g.lineJoin = g.lineCap = 'round';
      // Measured across the picture and not along the thread, so a change of numeral never moves the colour.
      const q = g.createLinearGradient(f.x0, 0, f.x0 + f.width, 0),
        e = clamp(f.p, 0.0001, 0.9999);
      q.addColorStop(Math.max(0, e - 0.015), f.p <= 0 ? pale : hue);
      q.addColorStop(Math.min(1, e + 0.015), f.p >= 1 ? hue : pale);
      g.strokeStyle = g.fillStyle = q;
      for (const s of strands) {
        g.beginPath();
        s.forEach((v) => {
          g.lineTo(...v);
        });
        g.stroke();
      }
      if (pull > 0) {
        g.globalAlpha = ease((pull - 0.35) * 2);
        const ends: Point[] = [[-60, H / 2], ...strands.flatMap((s) => [s[0]!, s[N - 1]!]), [W + 60, H / 2]];
        g.beginPath();
        for (let i = 0; i < ends.length; i += 2) {
          g.moveTo(...ends[i]!);
          g.lineTo(...ends[i + 1]!);
        }
        g.stroke();
      }
      g.globalAlpha = 1 - ease((f.since - 300) / 900);
      for (const s of f.slots)
        if (s.ch === ':')
          for (const v of [-0.5, -0.2]) {
            g.beginPath();
            g.arc(s.x + s.w / 2, f.base + v * f.px, 0.066 * f.px, 0, 7);
            g.fill();
          }
      g.globalAlpha = 1;
    },
  };
}
