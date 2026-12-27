import {
  W,
  H,
  rng,
  clamp,
  ease,
  lerp,
  backOut,
  shuffled,
  rgb,
  blend,
  sheet,
  ctx,
  outline,
  type Ctx,
  type Glyph,
  type Point,
  type Random,
} from '../draw.ts';
import type { PutNumerals, Scene } from '../scene.ts';
import { shade, solid } from '../shade.ts';

// Maximalist: more of everything, and then more. The numerals stay plain and edged, so they can still be read.
/** One of the numerals' layers: its colour, the width of its line (0: filled) and how far it is moved. */
type Layer = readonly [color: string, width: number, dx?: number, dy?: number];
const edged = (g: Ctx, put: PutNumerals, layers: readonly Layer[], a = 1) => {
  g.save();
  g.globalAlpha = a;
  g.lineJoin = 'round';
  for (const [c, w, dx = 0, dy = 0] of layers) {
    g.save();
    g.translate(dx, dy);
    put(g, (k: Ctx, gl: Glyph) => {
      const p = outline(gl);
      if (w) {
        k.strokeStyle = c;
        k.lineWidth = w;
        k.stroke(p);
      } else {
        k.fillStyle = c;
        k.fill(p);
      }
    });
    g.restore();
  }
  g.restore();
};

// Full bloom: a dark garden. Flowers open from the edges inward, until at zero they take the numerals as well.
type Flower = {
  x: number;
  y: number;
  leaf: boolean;
  a: number;
  s: number;
  k: number;
  l: number;
  o: number;
  at: number;
};
export function bloom(): Scene {
  const SETS = [
    ['#e8385a', '#ff8f6b', '#ffd166', '#f7a6c4', '#b83a8c', '#fff1dc', '#ff5d3a', '#7d5bd0'],
    ['#ff6b4a', '#ffb347', '#ffe08a', '#e8437a', '#fff4e0', '#4fa3d8', '#c43c5c', '#f29bb8'],
    ['#d6336c', '#f783ac', '#ffd43b', '#ff922b', '#9775fa', '#fff0e6', '#e8590c', '#74c0fc'],
  ];
  let sprites: { seed: number; list: OffscreenCanvas[] } = { seed: -1, list: [] };
  let made: ReturnType<typeof grow> | undefined;
  const S = 420,
    petal = (g: Ctx, r0: number, r1: number, w: number, tip: number) => {
      g.beginPath();
      g.moveTo(0, -r0);
      g.bezierCurveTo(w, -lerp(r0, r1, 0.35), w * tip, -r1 * 0.98, 0, -r1);
      g.bezierCurveTo(-w * tip, -r1 * 0.98, -w, -lerp(r0, r1, 0.35), 0, -r0);
    };
  function sprite(kind: number, a: string, b: string, r: Random) {
    const c = sheet(S, S),
      g = ctx(c);
    g.translate(S / 2, S / 2);
    const R = S * 0.47;
    const ring = (
      n: number,
      r0: number,
      r1: number,
      w: number,
      tip: number,
      from: string,
      to: string,
      off = 0,
      vein = true,
    ) => {
      for (let i = 0; i < n; i++) {
        g.save();
        g.rotate(((i + off + (r() - 0.5) * 0.16) / n) * 2 * Math.PI);
        const k = 0.93 + 0.1 * r();
        g.scale(k, k);
        petal(g, r0, r1, w, tip);
        const q = g.createLinearGradient(0, -r0, 0, -r1);
        q.addColorStop(0, from);
        q.addColorStop(1, to);
        g.fillStyle = q;
        g.fill();
        g.strokeStyle = blend(a, '#200a1c', 0.55, 0.4);
        g.lineWidth = 2;
        g.stroke();
        if (vein) {
          g.strokeStyle = blend(a, '#200a1c', 0.4, 0.3);
          g.lineWidth = 1.5;
          for (const d of [-0.3, 0, 0.3]) {
            g.beginPath();
            g.moveTo(0, -r0);
            g.quadraticCurveTo(d * w, -lerp(r0, r1, 0.5), d * w * 0.9, -lerp(r0, r1, 0.82));
            g.stroke();
          }
        }
        g.restore();
      }
    };
    const dark = blend(a, '#2a0820', 0.5),
      light = blend(a, '#ffffff', 0.4),
      heart = (rr: number, col: string, n: number) => {
        g.fillStyle = col;
        g.beginPath();
        g.arc(0, 0, rr, 0, 7);
        g.fill();
        for (let i = 0; i < n; i++) {
          const t = i * 2.39996,
            d = rr * Math.sqrt(i / n);
          g.fillStyle = i % 2 ? blend(col, '#3a1606', 0.55) : blend(col, '#fff3b0', 0.55);
          g.beginPath();
          g.arc(d * Math.cos(t), d * Math.sin(t), rr * 0.075, 0, 7);
          g.fill();
        }
      };
    if (kind === 0) {
      for (let i = 0; i < 6; i++)
        ring(
          17 - i * 2,
          4,
          R * (1 - i * 0.145),
          R * (0.2 - i * 0.015),
          0.9,
          dark,
          i % 2 ? a : light,
          i * 0.5,
          i < 2,
        );
      heart(R * 0.12, b, 24);
    } else if (kind === 1) {
      ring(22, R * 0.15, R, R * 0.12, 0.75, a, light);
      ring(22, R * 0.15, R * 0.82, R * 0.1, 0.75, dark, a, 0.5, false);
      heart(R * 0.27, b, 90);
    } else if (kind === 2) {
      ring(5, 0, R, R * 0.68, 1.25, dark, a);
      ring(5, 0, R * 0.55, R * 0.32, 1.1, dark, light, 0.5);
      for (let i = 0; i < 16; i++) {
        const t = i * 0.3927,
          d = R * (0.24 + 0.09 * (i % 2));
        g.strokeStyle = b;
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(d * Math.cos(t), d * Math.sin(t));
        g.stroke();
        g.fillStyle = b;
        g.beginPath();
        g.arc(d * Math.cos(t), d * Math.sin(t), 6, 0, 7);
        g.fill();
      }
      heart(R * 0.1, '#3b1d2c', 10);
    } else if (kind === 3) {
      const n = 9;
      for (let i = 0; i < n; i++) {
        g.save();
        g.rotate(i * 1.05);
        const rr = R * (1 - i / n) * 0.98;
        g.fillStyle = blend(blend6(a, i / n), '#ffffff', 0);
        g.beginPath();
        for (let k = 0; k <= 60; k++) {
          const t = (k / 60) * 2 * Math.PI,
            d = rr * (0.93 + 0.07 * Math.cos(t * 5));
          g.lineTo(d * Math.cos(t), d * Math.sin(t));
        }
        g.fill();
        g.strokeStyle = blend(a, '#200a1c', 0.55, 0.5);
        g.lineWidth = 2.5;
        g.stroke();
        g.restore();
      }
    } else {
      g.strokeStyle = '#12382e';
      for (let i = 0; i < 9; i++)
        for (const s of i ? [-1, 1] : [0]) {
          g.save();
          g.translate(0, lerp(R * 0.8, -R * 0.55, i / 8));
          g.rotate(s * (1.05 - i * 0.05));
          petal(g, 0, R * (0.62 - i * 0.03), R * 0.13, 0.5);
          const q = g.createLinearGradient(0, 0, 0, -R * 0.6);
          q.addColorStop(0, '#1c5a45');
          q.addColorStop(1, i % 2 ? '#4f9d69' : '#2f7d5b');
          g.fillStyle = q;
          g.fill();
          g.restore();
        }
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(0, R);
      g.lineTo(0, -R * 0.6);
      g.stroke();
    }
    const o = sheet(S + 60, S + 60),
      k = ctx(o);
    k.shadowColor = 'rgba(4,14,12,.6)';
    k.shadowBlur = 24;
    k.drawImage(c, 30, 30);
    return o;
  }
  const blend6 = (a: string, t: number) => {
    const A = rgb(a),
      B = t < 0.5 ? [255, 255, 255] : [50, 8, 35],
      k = Math.abs(t - 0.45) * 0.75;
    return (
      '#' +
      A.map((v, i) =>
        Math.round(lerp(v, B[i]!, k))
          .toString(16)
          .padStart(2, '0'),
      ).join('')
    );
  };
  function grow(seed: number) {
    const r = rng(seed + 401),
      pal = SETS[(seed - 1) % 3]!;
    if (sprites.seed !== seed) {
      const r = rng(seed + 811);
      sprites = { seed, list: [] };
      for (let i = 0; i < 16; i++) sprites.list.push(sprite(i % 4, pal[i % 8]!, pal[(i * 3 + 2) % 8]!, r));
      for (let i = 0; i < 3; i++) sprites.list.push(sprite(4, '#2f7d5b', '#2f7d5b', r));
    }
    const all: Flower[] = [];
    for (let i = 0; i < 520; i++) {
      const x = r() * W,
        y = r() * H,
        edge = Math.min(
          1,
          Math.hypot(
            Math.max(0, Math.abs(x - W / 2) - 330) / 630,
            Math.max(0, Math.abs(y - H / 2) - 90) / 450,
          ),
        );
      all.push({
        x,
        y,
        leaf: r() < 0.3,
        a: r() * 7,
        s: 0.24 + 0.42 * r(),
        k: Math.floor(r() * 16),
        l: Math.floor(r() * 3),
        o: (1 - edge) * 0.8 + 0.3 * r(),
        at: 0,
      });
    }
    all
      .sort((a, b) => a.o - b.o)
      .forEach((q, i) => {
        q.at = i / all.length;
      });
    const end: Flower[] = [];
    for (let i = 0; i < 230; i++) {
      const x = r() * W,
        y = r() * H;
      end.push({
        x,
        y,
        a: r() * 7,
        s: 0.42 + 0.5 * r(),
        k: Math.floor(r() * 16),
        leaf: false,
        l: 0,
        o: 0,
        at: 300 + Math.hypot(x - W / 2, y - H / 2) * 2.6 + r() * 900,
      });
    }
    end.sort((a, b) => a.at - b.at);
    const c = sheet(),
      g = ctx(c);
    g.fillStyle = '#0c2420';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 260; i++) {
      g.save();
      g.translate(r() * W, r() * H);
      g.rotate(r() * 7);
      g.globalAlpha = 0.3;
      const s = 160 + 160 * r();
      g.drawImage(sprites.list[16 + (i % 3)]!, -s / 2, -s / 2, s, s);
      g.restore();
    }
    g.globalAlpha = 0.45;
    g.fillStyle = '#0c2420';
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;
    return { seed, all, end, c, n: 0, m: 0, over: sheet() };
  }
  const stamp = (g: Ctx, q: Flower, k: number, sp: OffscreenCanvas, t = 0) => {
    const s = 480 * q.s * backOut(k);
    g.save();
    g.translate(q.x, q.y);
    g.rotate(q.a + 0.9 * (1 - ease(k)) + t);
    g.drawImage(sp, -s / 2, -s / 2, s, s);
    g.restore();
  };
  return {
    face: 'rozha',
    cell: 0.72,
    colon: 0.34,
    size: 0.46,
    cy: 0.5,
    change: 350,
    front(g, f, put) {
      const span = Math.max(1.4, f.total * 0.012),
        done = (q: Flower) => ((f.p - q.at * 0.97) * f.total) / span;
      const pic = (q: Flower) => sprites.list[q.leaf ? 16 + q.l : q.k];
      if (made?.seed !== f.seed || (made.n && done(made.all[made.n - 1]!) < 1)) made = grow(f.seed);
      const k = ctx(made.c);
      while (made.n < made.all.length && done(made.all[made.n]!) >= 1) {
        const q = made.all[made.n++];
        stamp(k, q!, 1, pic(q!)!);
      }
      g.drawImage(made.c, 0, 0);
      for (let i = made.n; i < made.all.length && done(made.all[i]!) > 0; i++)
        stamp(g, made.all[i]!, done(made.all[i]!), pic(made.all[i]!)!);
      const old = (q: Flower) => (f.since - q.at) / 900;
      if (f.since < 5200) {
        g.save();
        g.shadowColor = 'rgba(6,22,20,.85)';
        g.shadowBlur = 60;
        edged(g, put, [['#0a211d', 0.12]]);
        g.restore();
        edged(g, put, [
          ['#0a211d', 0.1],
          ['#e9b949', 0.045],
          ['#fff6e2', 0],
        ]);
      }
      if (!f.since) {
        if (made.m) {
          made.over = sheet();
          made.m = 0;
        }
        return;
      }
      if (made.m && old(made.end[made.m - 1]!) < 1) {
        made.over = sheet();
        made.m = 0;
      }
      const o = ctx(made.over);
      while (made.m < made.end.length && old(made.end[made.m]!) >= 1) {
        const q = made.end[made.m++];
        stamp(o, q!, 1, sprites.list[q!.k]!);
      }
      g.drawImage(made.over, 0, 0);
      for (let i = made.m; i < made.end.length && old(made.end[i]!) > 0; i++)
        stamp(g, made.end[i]!, old(made.end[i]!), sprites.list[made.end[i]!.k]!);
      const r = rng(f.seed + 77);
      for (let i = 0; i < 70; i++) {
        const x = r() * W,
          ph = r() * 1300,
          sp = 60 + 90 * r(),
          a = clamp((f.since - 3800) / 1500),
          y = (((f.since / 1000) * sp + ph) % 1220) - 60,
          c = SETS[(f.seed - 1) % 3]![Math.floor(r() * 8)];
        if (!a) break;
        g.save();
        g.globalAlpha = a;
        g.translate(x + 50 * Math.sin(f.since / 1300 + ph), y);
        g.rotate(f.since / 900 + ph);
        g.scale(1, 0.45 + 0.5 * Math.sin(f.since / 600 + ph));
        petal(g, -18, 26, 20, 1);
        g.fillStyle = blend(c!, '#ffffff', 0.3);
        g.fill();
        g.restore();
      }
    },
  };
}

// Rose window: glass and lead, dark until the sun gets round to each piece.
export function rose(): Scene {
  return {
    face: 'archivo',
    cell: 0.72,
    colon: 0.37,
    size: 0.42,
    cy: 0.5,
    change: 400,
    front(g, f, put) {
      shade(
        g,
        'rose',
        `
vec3 jewel(float h){vec3 a[7]=vec3[7](vec3(.03,.10,.62),vec3(.02,.34,.80),vec3(.74,.03,.09),vec3(.96,.60,.05),vec3(.03,.46,.27),vec3(.42,.06,.52),vec3(.93,.25,.06));return a[int(clamp(h,0.,.999)*7.)];}
vec3 pic(vec2 uv,vec2 p){
  float r=length(p),a=atan(p.x,p.y),lead=1.,id=0.,rr=0.;
  // rings of petals, each its own number of pieces
  float ed[8]=float[8](.0,.075,.17,.285,.40,.53,.72,1.25);float n[7]=float[7](1.,12.,12.,24.,24.,36.,48.);
  for(int i=0;i<7;i++){if(r>=ed[i]&&r<ed[i+1]){
    float k=n[i],s=a/6.28318*k+(i%2==0?.5:0.),c=floor(s),x=fract(s)-.5,w=6.28318*r/k,y=(r-ed[i])/(ed[i+1]-ed[i]),th=ed[i+1]-ed[i];
    lead=min(r-ed[i],ed[i+1]-r);if(i==0){lead=ed[1]-r;id=.5;break;}
    lead=min(lead,(.5-abs(x))*w);id=mod(c,k)+float(i)*61.;
    float sym=mod(c,2.)*3.+float(i)*7.;
    // a petal, a lozenge or a circle inside each
    float d;if(i==1||i==4){d=(abs(x)*1.12+abs(y-.5)*.95-.5)*min(w,th)*.9;}
    else if(i==2||i==5){float hh=.46*sqrt(max(0.,y))*sqrt(max(0.,1.-y*y*.96))*1.18;d=(abs(x)-hh)*w*.8;}
    else{d=length(vec2(x*w,(y-.5)*th))-min(w,th)*.36;}
    lead=min(lead,abs(d));if(d<0.){id+=1000.;sym+=3.;}
    else if(y>.5&&i!=3){id+=500.;sym+=1.;}
    rr=sym;break;}}
  float cut=no(p*9.+S)-.5;float e=ss(.3,5.,E);
  float hue=h1(rr+floor(S)),dim=h1(id*1.7+S);
  vec3 g=jewel(hue)*(.62+.6*dim);g=mix(g,vec3(.98,.86,.55),step(.90,h1(id+S*3.)));if(id==.5)g=vec3(1.,.82,.36);
  float grain=.72+.55*fb(p*13.+id)+.18*(no(p*70.)-.5);
  float o=.10+.86*(.62*h1(id*3.1+S)+.38*clamp(r/1.02,0.,1.));
  float lit=max(ss(o-.02,o+.05,P*1.02),ss(0.,.25,e*1.4-r));
  float sun=.72+.5*exp(-length(p-vec2(mix(-.9,.6,P),.45))*1.4);
  vec3 c=g*grain*mix(.15,1.18*sun+.35*e*exp(-r*1.5),lit);
  c*=.86+.14*ss(.0,.012,lead);
  c=mix(vec3(.010,.010,.018)+.03*lit*vec3(1.,.8,.5),c,ss(.0024,.0048,lead+.001*cut));
  c+=g*lit*.10*exp(-lead*30.);
  // the numerals: white glass in a wide lead edge
  float m=soft(uv,1.),wide=soft(uv,3.4),k=1.-ss(.8,3.6,E+(r-.5)*-1.6);
  c*=1.-.8*ss(0.,.55,soft(uv,5.3))*k;
  c=mix(c,vec3(.012,.012,.02),ss(.10,.26,wide)*k);
  vec3 white=vec3(1.,.95,.82)*(.90+.16*(fb(p*7.+3.)-.5)+.10*uv.y);
  float vein=ss(.0015,.004,lead);
  c=mix(c,mix(white*.80,white,mix(1.,vein,1.-k)),ss(.42,.58,m)*k);
  float an=no(vec2(a*7.,T*.10))*no(vec2(a*15.,-T*.07+3.));
  c+=vec3(1.,.82,.52)*e*(.30*exp(-r*3.4)+.35*an*exp(-r*1.4));
  return c;
}`,
        f,
        solid(put),
        { color: '#0a0a12', ink: '#fff2d1' },
      );
    },
  };
}

// Quilt: patch after patch is sewn on, no two rows alike; at zero they all turn over and it is one star.
type Quilted = {
  seed: number;
  a: OffscreenCanvas;
  b: OffscreenCanvas;
  l: OffscreenCanvas;
  list: { i: number; j: number; a: number; at: number }[];
};
export function quilt(): Scene {
  const C = 120,
    NX = 16,
    NY = 9,
    PAL = [
      ['#d9412f', '#f2b33d', '#1f6f78', '#f4e4c8', '#23355e', '#e88aa0', '#7da453', '#8a3b6e'],
      ['#c8324f', '#f0a03c', '#2b5f9e', '#f7ead0', '#3b2a55', '#58a89a', '#e9715a', '#d9c24a'],
      ['#e2572b', '#f6c667', '#17616b', '#f3e7d3', '#472036', '#d66a8f', '#93a83c', '#3d73b5'],
    ];
  let made: Quilted | undefined;
  function patch(g: Ctx, r: Random, pal: readonly string[]) {
    const [a, b, c] = shuffled([...pal], r),
      k = Math.floor(r() * 10);
    g.save();
    g.beginPath();
    g.rect(0, 0, C, C);
    g.clip();
    g.fillStyle = a!;
    g.fillRect(0, 0, C, C);
    g.fillStyle = b!;
    const tri = (...p: number[]) => {
      g.beginPath();
      for (let i = 0; i < p.length; i += 2) g.lineTo(p[i]!, p[i + 1]!);
      g.fill();
    };
    if (k === 0) for (let i = 0; i < 6; i++) g.fillRect(i * 20, 0, 10, C);
    else if (k === 1)
      for (let i = 0; i < 16; i++) {
        g.beginPath();
        g.arc((i % 4) * 34 + (Math.floor(i / 4) % 2) * 17, Math.floor(i / 4) * 34 + 8, 8, 0, 7);
        g.fill();
      }
    else if (k === 2)
      for (let i = 0; i < 16; i++) {
        if ((i + Math.floor(i / 4)) % 2) g.fillRect((i % 4) * 30, Math.floor(i / 4) * 30, 30, 30);
      }
    else if (k === 3) {
      tri(0, 0, 60, 0, 60, 60);
      tri(C, 0, C, 60, 60, 60);
      tri(C, C, 60, C, 60, 60);
      tri(0, C, 0, 60, 60, 60);
    } else if (k === 4)
      for (let i = 5; i >= 0; i--) {
        g.fillStyle = [a, b, c][i % 3]!;
        g.beginPath();
        g.arc(0, C, (i + 1) * 20, 0, 7);
        g.fill();
      }
    else if (k === 5)
      for (let i = 0; i < 5; i++) {
        g.fillStyle = [b, c, a, b, c][i]!;
        const s = C - i * 24;
        g.save();
        g.translate(60, 60);
        g.fillRect(-s / 2, -s / 2, s, s);
        g.restore();
      }
    else if (k === 6) {
      for (let j = 0; j < 4; j++) {
        g.beginPath();
        g.moveTo(0, j * 30 + 20);
        for (let i = 0; i <= 6; i++) g.lineTo(i * 20, j * 30 + (i % 2 ? 5 : 20));
        g.lineWidth = 9;
        g.strokeStyle = (j % 2 ? b : c)!;
        g.stroke();
      }
    } else if (k === 7) {
      for (let i = 0; i < 8; i++) {
        g.save();
        g.translate(60, 60);
        g.rotate((i * Math.PI) / 4);
        g.fillStyle = (i % 2 ? b : c)!;
        g.beginPath();
        g.ellipse(0, -30, 11, 25, 0, 0, 7);
        g.fill();
        g.restore();
      }
      g.fillStyle = pal[1]!;
      g.beginPath();
      g.arc(60, 60, 12, 0, 7);
      g.fill();
    } else if (k === 8)
      for (let i = 0; i < 9; i++) {
        const x = (i % 3) * 40,
          y = Math.floor(i / 3) * 40;
        g.fillStyle = (i % 2 ? b : c)!;
        tri(x, y + 40, x + 20, y, x + 40, y + 40);
      }
    else {
      g.fillStyle = b!;
      tri(60, 0, C, 60, 60, C, 0, 60);
      g.fillStyle = c!;
      tri(60, 26, 94, 60, 60, 94, 26, 60);
    }
    g.restore();
  }
  // Woven threads, a turned edge and a line of stitches make any square of colour into cloth.
  function cloth(g: Ctx) {
    for (let i = 0; i < C; i += 3) {
      g.fillStyle = i % 2 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.05)';
      g.fillRect(0, i, C, 1.5);
      g.fillRect(i, 0, 1.5, C);
    }
    const q = g.createRadialGradient(60, 52, 20, 60, 60, 86);
    q.addColorStop(0, 'rgba(255,255,255,.13)');
    q.addColorStop(0.7, 'rgba(0,0,0,0)');
    q.addColorStop(1, 'rgba(20,8,20,.36)');
    g.fillStyle = q;
    g.fillRect(0, 0, C, C);
    g.strokeStyle = 'rgba(255,250,235,.8)';
    g.lineWidth = 2.4;
    g.setLineDash([9, 7]);
    g.strokeRect(8, 8, C - 16, C - 16);
    g.setLineDash([]);
  }
  // One star of eight points, each a large diamond pieced from small ones, on squares of the dark cloths.
  function star(g: Ctx, pal: readonly string[]) {
    for (let j = 0; j < NY; j++)
      for (let i = 0; i < NX; i++) {
        const d = Math.max(Math.abs(i - 7.5) - 3.5, Math.abs(j - 4));
        g.fillStyle = (Math.floor(d) % 2 ? pal[4] : pal[2])!;
        g.fillRect(i * C, j * C, C, C);
      }
    const L = 285,
      K = 6,
      cols = [
        '#fff3d6',
        pal[1],
        pal[1],
        pal[0],
        pal[5],
        '#fff3d6',
        pal[7],
        pal[0],
        pal[1],
        pal[6],
        '#fff3d6',
      ];
    g.save();
    g.translate(W / 2, H / 2);
    g.rotate(-Math.PI / 8);
    for (let n = 0; n < 8; n++) {
      const p = (n * Math.PI) / 4,
        q = p + Math.PI / 4,
        at = (u: number, v: number): Point => [
          (L / K) * (u * Math.cos(p) + v * Math.cos(q)),
          (L / K) * (u * Math.sin(p) + v * Math.sin(q)),
        ];
      for (let u = 0; u < K; u++)
        for (let v = 0; v < K; v++) {
          g.beginPath();
          for (const e of [at(u, v), at(u + 1, v), at(u + 1, v + 1), at(u, v + 1)]) g.lineTo(...e);
          g.closePath();
          g.fillStyle = cols[u + v]!;
          g.fill();
          g.strokeStyle = 'rgba(40,10,30,.35)';
          g.lineWidth = 2;
          g.stroke();
        }
    }
    g.restore();
  }
  function sew(seed: number): Quilted {
    const r = rng(seed + 907),
      pal = PAL[(seed - 1) % 3]!,
      a = sheet(),
      b = sheet(),
      A = ctx(a),
      B = ctx(b),
      list: Quilted['list'] = [];
    star(B, pal);
    for (let j = 0; j < NY; j++)
      for (let i = 0; i < NX; i++) {
        for (const [k, draw] of [
          [A, () => patch(A, r, pal)],
          [B, () => {}],
        ] as const) {
          k!.save();
          k!.translate(i * C, j * C);
          draw();
          cloth(k!);
          k!.restore();
        }
        list.push({ i, j, a: (r() - 0.5) * 0.5, at: 0 });
      }
    shuffled(list, r);
    list.forEach((q, n) => {
      q.at = (n / list.length) * 0.985;
    });
    const l = sheet(),
      g = ctx(l);
    g.fillStyle = '#e9dcc3';
    g.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 4) {
      g.fillStyle = 'rgba(120,90,50,.07)';
      g.fillRect(0, y, W, 2);
    }
    for (let x = 0; x < W; x += 4) g.fillRect(x, 0, 2, H);
    g.strokeStyle = 'rgba(60,90,140,.35)';
    g.lineWidth = 2;
    g.setLineDash([4, 6]);
    g.beginPath();
    for (let i = 1; i < NX; i++) {
      g.moveTo(i * C, 0);
      g.lineTo(i * C, H);
    }
    for (let j = 1; j < NY; j++) {
      g.moveTo(0, j * C);
      g.lineTo(W, j * C);
    }
    g.stroke();
    return { seed, a, b, l, list };
  }
  return {
    face: 'abril',
    cell: 0.69,
    colon: 0.3,
    size: 0.46,
    cy: 0.5,
    change: 350,
    front(g, f, put) {
      if (made?.seed !== f.seed) made = sew(f.seed);
      g.drawImage(made.l, 0, 0);
      const lift: [Quilted['list'][number], number][] = [];
      for (const q of made.list) {
        const t = f.p >= 1 ? 1 : clamp(((f.p - q.at) * f.total) / 0.9);
        if (t <= 0) continue;
        if (t < 1) {
          lift.push([q, t]);
          continue;
        }
        const x = q.i * C,
          y = q.j * C,
          u = f.since > 0 ? clamp((f.since - 1300 - Math.hypot(q.i - 7.5, (q.j - 4) * 1.2) * 330) / 800) : 0;
        if (!u) {
          g.drawImage(made.a, x, y, C, C, x, y, C, C);
          continue;
        }
        const s = Math.abs(Math.cos(u * Math.PI));
        g.fillStyle = '#5a4030';
        if (u < 1) g.fillRect(x, y, C, C);
        g.drawImage(
          u < 0.5 ? made.a : made.b,
          x,
          y,
          C,
          C,
          x + 60 - 60 * s,
          y - 14 * Math.sin(u * Math.PI),
          C * s,
          C,
        );
      }
      for (const [q, t] of lift) {
        const k = 1 + 0.5 * (1 - ease(t));
        g.save();
        g.globalAlpha = ease(t * 2.5);
        g.translate(q.i * C + 60, q.j * C + 60);
        g.rotate(q.a * (1 - ease(t)));
        g.scale(k, k);
        g.shadowColor = 'rgba(30,10,20,.5)';
        g.shadowBlur = 34 * (1 - t);
        g.shadowOffsetY = 22 * (1 - t);
        g.drawImage(made.a, q.i * C, q.j * C, C, C, -60, -60, C, C);
        g.restore();
      }
      // Numerals of heavy cream felt, sewn round the edge. The stitches come undone first.
      const off = ease((f.since - 900) / 1500);
      if (off >= 1) return;
      g.save();
      g.shadowColor = 'rgba(20,8,24,.6)';
      g.shadowBlur = 30;
      g.shadowOffsetY = 12;
      g.globalAlpha = 1 - off;
      edged(g, put, [['#1d1a38', 0.13]], 1 - off);
      g.restore();
      edged(
        g,
        put,
        [
          ['#1d1a38', 0.13],
          ['#fff5df', 0],
        ],
        1 - off,
      );
      g.save();
      g.globalAlpha = 1 - ease(f.since / 700);
      put(g, (k, gl) => {
        k.strokeStyle = '#ffd36b';
        k.lineWidth = 0.011;
        k.setLineDash([0.034, 0.024]);
        k.save();
        k.lineJoin = 'round';
        k.stroke(outline(gl));
        k.restore();
      });
      g.restore();
    },
  };
}

// Marquee: a variety show. The bulbs come on one by one round the frame; nothing blinks.
export function marquee(): Scene {
  const RAY = [
      ['#f2542d', '#f5a623', '#f7d774', '#0e9594', '#127475', '#e84a7a'],
      ['#e63973', '#ff8c42', '#ffd23f', '#3bceac', '#0e7c9b', '#8447b8'],
      ['#ff5e5b', '#ffb400', '#ffe08a', '#00a6a6', '#344e9e', '#d14fa0'],
    ],
    N = 124;
  // A bulb catches the way a real one does: a few uneven tries, more of them good, and then it holds.
  const chance = (a: number, b: number) => {
    const x = Math.sin(a * 91.7 + b * 47.3 + 3.1) * 43758.5453;
    return x - Math.floor(x);
  };
  const strike = (i: number, s: number) => {
    if (s <= 0) return 0;
    const u = s / (0.7 + 0.5 * chance(i, 99));
    if (u >= 1) return 1;
    const k = Math.floor(s / 0.07),
      h = chance(i, k);
    return h < 0.22 + 0.55 * u ? 0.45 + 0.55 * chance(k, i) : 0.06;
  };
  const spot = (n: number) => {
    const m = 40,
      w = W - 2 * m,
      h = H - 2 * m,
      L = 2 * (w + h);
    let s = ((n / N) * L + w / 2) % L;
    if (s < w) return [m + s, m];
    s -= w;
    if (s < h) return [W - m, m + s];
    s -= h;
    if (s < w) return [W - m - s, H - m];
    return [m, H - m - (s - w)];
  };
  const starPath = (g: Ctx, x: number, y: number, R: number, k = 0.45, a = 0) => {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const t = a - Math.PI / 2 + (i * Math.PI) / 5,
        d = i % 2 ? R * k : R;
      g.lineTo(x + d * Math.cos(t), y + d * Math.sin(t));
    }
    g.closePath();
  };
  return {
    face: 'anton',
    cell: 0.47,
    colon: 0.25,
    size: 0.56,
    cy: 0.5,
    change: 300,
    front(g, f, put) {
      const pal = RAY[(f.seed - 1) % 3]!,
        cx = W / 2,
        cy = H / 2,
        end = f.since,
        turn = f.t * 0.018;
      g.fillStyle = '#3a1030';
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < 24; i++) {
        const on = ease((f.p * 1.02 - ((i * 7) % 24) / 24) * 14),
          a = turn + (i * Math.PI) / 12;
        g.fillStyle = blend(i % 2 ? '#4a163c' : '#571c42', pal[i % 6]!, on);
        g.beginPath();
        g.moveTo(cx, cy);
        g.lineTo(cx + 1300 * Math.cos(a), cy + 1300 * Math.sin(a));
        g.lineTo(cx + 1300 * Math.cos(a + 0.263), cy + 1300 * Math.sin(a + 0.263));
        g.fill();
      }
      for (let i = 5; i >= 0; i--) {
        const R = 330 + i * 46;
        for (const s of [-1, 1]) {
          g.fillStyle = pal[(i + (s > 0 ? 3 : 0)) % 6]!;
          g.beginPath();
          g.arc(cx + s * 960, H + 40, R, 0, 7);
          g.fill();
          g.beginPath();
          g.arc(cx + s * 960, -40, R * 0.8, 0, 7);
          g.fill();
        }
      }
      for (const s of [-1, 1])
        for (const [y, R] of [
          [H + 40, 284],
          [-40, 220],
        ]) {
          g.fillStyle = '#3a1030';
          g.beginPath();
          g.arc(cx + s * 960, y!, R!, 0, 7);
          g.fill();
          g.fillStyle = '#fff0c9';
          starPath(g, cx + s * 830, y! > 500 ? H - 130 : 125, 62, 0.45, 0.2 * s + 0.1 * Math.sin(f.t * 0.7));
          g.fill();
        }
      const r = rng(f.seed + 3);
      for (let i = 0; i < 26; i++) {
        const a = r() * 7,
          d = 420 + 480 * r(),
          x = cx + d * 1.25 * Math.cos(a),
          y = cy + d * 0.62 * Math.sin(a),
          R = 13 + 20 * r();
        g.fillStyle = '#fff0c9';
        starPath(g, x, y, R, 0.42, r() + 0.2 * Math.sin(f.t * 0.8 + i));
        g.fill();
      }
      // The star that was behind the numerals.
      const big = end > 0 ? backOut((end - 900) / 1500) : 0;
      if (big > 0)
        for (const [k, c] of [
          [1.32, '#3a1030'],
          [1.24, pal[0]],
          [1.08, pal[1]],
          [0.92, pal[2]],
          [0.74, '#fff6dd'],
        ] as [number, string][]) {
          g.fillStyle = c!;
          g.lineJoin = 'round';
          starPath(g, cx, cy + 22, 370 * big * k!, 0.5, 0.05 * Math.sin(f.t * 0.6));
          g.fill();
          g.strokeStyle = c!;
          g.lineWidth = 26;
          g.stroke();
        }
      if (!end) {
        const step: Layer[] = [['#2a0a24', 0.13, 34, 34]];
        for (let i = 5; i > 0; i--) step.push([pal[(i + 4) % 6]!, 0.075, i * 6, i * 6]);
        edged(g, put, [...step, ['#2a0a24', 0.075], ['#fff6dd', 0]]);
      } else {
        const colr = [...pal, '#fff6dd', '#fff6dd'],
          c = rng(f.seed + 31),
          t = end / 1000;
        for (let i = 0; i < 760; i++) {
          const s = f.slots[Math.floor(c() * f.slots.length)],
            x0 = s!.x + c() * s!.w,
            y0 = f.base - 0.71 * f.px * c(),
            a = Math.atan2(y0 - cy, x0 - cx) + (c() - 0.5),
            v = 500 + 1100 * c(),
            dr = 1.7 + c(),
            fall = 95 + 120 * c(),
            ph = c() * 7,
            w = 13 + 17 * c(),
            k = (1 - Math.exp(-t * dr)) / dr,
            x = x0 + v * Math.cos(a) * k + 30 * Math.sin(t * 1.6 + ph) * clamp(t),
            loop = y0 + v * Math.sin(a) * k - 190 * k + fall * t,
            y = i % 4 ? loop : ((((loop + 80) % (H + 160)) + H + 160) % (H + 160)) - 80;
          const col = colr[Math.floor(c() * 8)]!;
          if (y > H + 40) continue;
          g.save();
          g.translate(x, y);
          g.rotate(ph + t * (1 + c() * 2));
          g.scale(1, Math.cos(t * (2 + c() * 2.5) + ph));
          g.fillStyle = col;
          g.fillRect(-w / 2, -w / 3, w, w * 0.66);
          g.restore();
        }
      }
      g.strokeStyle = '#2a0a24';
      g.lineWidth = 80;
      g.strokeRect(40, 40, W - 80, H - 80);
      g.strokeStyle = pal[1]!;
      g.lineWidth = 7;
      g.strokeRect(80, 80, W - 160, H - 160);
      g.strokeRect(5, 5, W - 10, H - 10);
      for (let i = 0; i < N; i++) {
        const [x, y] = spot(i),
          on = strike(i, ((f.p * N * 1.005 - i) * f.total) / N + f.since / 1000),
          soft = 0.86 + 0.14 * Math.sin(f.t * 1.4 - i * 0.35);
        if (on > 0) {
          const q = g.createRadialGradient(x!, y!, 0, x!, y!, 46);
          q.addColorStop(0, `rgba(255,214,120,${0.75 * on * soft})`);
          q.addColorStop(1, 'rgba(255,170,60,0)');
          g.fillStyle = q;
          g.fillRect(x! - 46, y! - 46, 92, 92);
        }
        g.fillStyle = blend('#6b3a4c', '#fff3c4', on * soft);
        g.beginPath();
        g.arc(x!, y!, 13, 0, 7);
        g.fill();
      }
    },
  };
}
