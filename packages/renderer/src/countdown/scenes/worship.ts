import { rng, clamp, ease, lerp, blend, sheet, ctx, outline } from '../draw.ts';
import type { Scene } from '../scene.ts';
import { shade, solid } from '../shade.ts';

// Contemporary worship. What makes these a set: everything stands on one axis; there is one light, and it is never a
// lamp; the numerals are cut like an inscription and give way at zero; nothing moves faster than breath; and each ends
// in a still picture dark enough to sing over.
// The opening: a wall of bare concrete, and a cut in it. The light comes down the cut for the whole time.
export function opening(): Scene {
  return {
    face: 'cinzel',
    cell: 0.72,
    colon: 0.34,
    size: 0.27,
    cy: 0.565,
    change: 600,
    front(g, f, put) {
      shade(
        g,
        'opening',
        `
float seg(vec2 p,vec2 a,vec2 b){vec2 d=b-a;return length(p-a-d*clamp(dot(p-a,d)/max(dot(d,d),1e-6),0.,1.));}
vec3 pic(vec2 uv,vec2 p){
  float fl=-.345,foot=mix(fl,.10,N),bar=mix(.205,.285,N),arm=.235*ss(1.6,6.,E),e=ss(1.6,7.,E);
  float front=mix(mix(.47,foot,P),fl,ss(1.4,5.,E)),w=.0068+.0022*e;vec2 q=p;float below=step(p.y,fl);
  float z=max(fl-p.y,0.);if(below>.5){q.y=fl+z*2.6;}
  // how far the light is, and how much of it there is
  float dv=seg(q,vec2(0,.62),vec2(0,front)),dh=seg(q,vec2(-arm,bar),vec2(arm,bar)),d=mix(dv,min(dv,dh),step(.002,arm));
  float amount=.35+.65*P;
  float fall=.030/(d+.030)*.62+.24*exp(-d*2.6);fall*=amount*(1.9+.6*e);
  vec3 lamp=vec3(1.,.90,.74);
  // concrete: poured in panels, each a little different, with the holes of the ties
  vec2 pn=vec2(.36,.235),c=vec2(p.x+.18,p.y-fl)/pn,id=floor(c),u=fract(c);
  float joint=min(min(u.x,1.-u.x)*pn.x,min(u.y,1.-u.y)*pn.y);
  vec2 h=abs(u-.5)-vec2(.27,.24);float tie=length(h*pn);
  float rough=.80+.22*fb(p*vec2(5.,7.)+S)+.10*(fb(p*vec2(34.,30.))-.5)+.10*(h2(id+S)-.5);
  rough*=1.-.45*ss(.0022,.0006,joint)-.0;rough*=1.-.5*ss(.0058,.0040,tie);rough+=.10*ss(.0012,.0,abs(tie-.0062));
  vec3 wall=vec3(.40,.385,.375)*rough;
  vec3 col=wall*(fall*lamp*1.35+vec3(.060,.068,.092));
  if(below>.5){ // a floor of dark polished boards takes the light toward us
    float per=1./(z+.05),x=p.x*per;float board=abs(fract(x*.9)-.5);
    float st=.78+.35*fb(vec2(x*7.,per*2.))-.35*ss(.49,.5,board);
    float reach=ss(.55,1.,P)*(1.-N*.6);
    float beam=exp(-abs(p.x)/(.010+z*.20))*exp(-z*2.4)*(.62+.45*e)*reach;
    float wide=exp(-abs(p.x)/(.06+z*1.1))*exp(-z*4.)*.16*reach;
    col=vec3(.30,.27,.25)*st*(fall*lamp*.42*exp(-z*4.5)+vec3(.030,.034,.046))+lamp*st*(beam+wide)*.75;
  }else{
    float cut=max(ss(w,w-.0016,abs(p.x))*ss(front-.002,front+.012,p.y),step(.002,arm)*ss(w,w-.0016,abs(p.y-bar))*ss(arm+.001,arm-.002,abs(p.x)));
    col=mix(col,vec3(1.,.975,.92)*1.08,cut);
  }
  // light in the air of the room
  float air=0.;for(int i=1;i<13;i++){float k=1.+float(i)*.11;vec2 a=vec2(p.x,p.y-bar)/k+vec2(0,bar);float v=ss(w*2.4,0.,abs(a.x))*ss(front-.03,front+.05,a.y);float o=step(.002,arm)*ss(w*2.4,0.,abs(a.y-bar))*ss(arm+.01,arm-.01,abs(a.x));air+=max(v,o)/(1.+float(i)*.35);}
  col+=lamp*air*.030*(.5+e)*(.8+.4*fb(p*3.+vec2(0,T*.02)));
  // the inscription: cut into the wall, so the light catches one side of every stroke
  float go=1.-ss(.2,2.6,E),m=mk(uv),sd=sign(p.x);
  float bev=soft(uv+vec2(sd*.0022,0.),1.)-soft(uv-vec2(sd*.0022,0.),1.);
  col*=1.-.35*ss(.02,.4,soft(uv,4.2))*go;
  vec3 ink=vec3(.97,.90,.77)*(.80+.18*clamp(fall*2.,0.,1.))*(.95+.08*rough)-bev*.22;
  col=mix(col,ink,m*go);
  return col*(1.-.34*dot(p*vec2(.8,1.),p*vec2(.8,1.)));
}`,
        f,
        (k) =>
          put(k, (q, gl) => {
            if (f.slots.length < 6 && gl === f.glyph(':')) q.globalAlpha *= 1 - ease((f.p - 0.42) / 0.1);
            q.fill(outline(gl));
          }),
        { color: '#0b0b0e', ink: '#f2e3c4' },
      );
    },
  };
}

// Candlelight: a candlelight service, seen from the back, and nothing of it but the flames. There is no room, no wax and
// no glow on anything: every light in the picture is a flame. One is passed on until everyone has it.
export function candles(): Scene {
  const HZ = 640,
    ROWS = 13;
  type Person = {
    x: number;
    h: number;
    d: number;
    far: number;
    ph: number;
    late: number;
    up: number;
    size: number;
    /** The share of the time at which the light reaches them. */
    at: number;
  };
  let sprites: { flame: OffscreenCanvas; halo: OffscreenCanvas } | undefined;
  let crowd: { seed: number; list: Person[] } | undefined;
  // The flame, once: clear at its foot, white in the middle, orange at the skin.
  function light() {
    const flame = sheet(96, 192);
    let k = ctx(flame);
    const d = k.createImageData(96, 192);
    for (let y = 0; y < 192; y++)
      for (let x = 0; x < 96; x++) {
        const v = 1 - (y + 0.5) / 192,
          u = Math.abs((x + 0.5) / 96 - 0.5) * 2,
          w = 1.5 * Math.sqrt(v) * (1 - v) ** 0.95 * 1.25,
          q = clamp(1 - u / Math.max(w, 1e-3));
        const core = ease(q / 0.6) * ease((v - 0.06) / 0.25),
          al = ease(q / 0.22) * ease(v / 0.16) * (0.55 + 0.45 * ease((v - 0.05) / 0.3)),
          i = (y * 96 + x) * 4;
        d.data[i] = 255;
        d.data[i + 1] = lerp(128, 246, core);
        d.data[i + 2] = lerp(34, 214, core ** 1.4);
        d.data[i + 3] = 255 * al;
      }
    k.putImageData(d, 0, 0);
    const halo = sheet(128, 128);
    k = ctx(halo);
    const h = k.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (let i = 0; i <= 12; i++) {
      const r = i / 12;
      h.addColorStop(
        r,
        `rgba(255,${Math.round(150 - 50 * r)},${Math.round(62 - 30 * r)},${(0.34 * Math.exp(-r * 4.2) * (1 - r)).toFixed(4)})`,
      );
    }
    k.fillStyle = h;
    k.fillRect(0, 0, 128, 128);
    return { flame, halo };
  }
  // Who stands where, and when the light reaches each of them. It starts with one, far off, and comes toward us.
  function people(seed: number) {
    if (crowd?.seed === seed) return crowd.list;
    const r = rng(seed + 5077),
      list: Person[] = [];
    for (let j = 0; j < ROWS; j++) {
      const d = 1.18 ** j;
      for (let i = -9; i <= 9; i++) {
        if (!i) continue; // the aisle
        const x = Math.sign(i) * 10 + i * 158 + (r() - 0.5) * 110,
          h = (r() - 0.5) * 130,
          a = r(),
          b = r(),
          c = r();
        const sx = 960 + x / d;
        if (sx < -30 || sx > 1950) continue;
        list.push({
          x,
          h,
          d: d * (1 + (a - 0.5) * 0.06),
          far: ROWS - 1 - j + Math.abs(i) * 0.6 + (b - 0.5) * 3.4,
          ph: c * 40,
          late: a,
          up: 0.85 + 0.3 * b,
          size: 0.88 + 0.24 * c,
          at: 0,
        });
      }
    }
    list.sort((m, n) => m.far - n.far);
    let sum = 0;
    for (const m of list) {
      m.at = sum;
      sum += 1 / m.d;
    }
    for (const m of list) m.at = (m.at / sum) * 0.985;
    list[0]!.at = -1; // someone always has it
    list.sort((m, n) => n.d - m.d);
    return (crowd = { seed, list }).list;
  }
  return {
    face: 'cinzel',
    cell: 0.72,
    colon: 0.34,
    size: 0.27,
    cy: 0.36,
    change: 600,
    front(g, f, put) {
      sprites ??= light();
      const { flame, halo } = sprites;
      g.fillStyle = '#030202';
      g.fillRect(0, 0, 1920, 1080);
      const e = f.since / 1000,
        go = 1 - ease(e / 1.8);
      if (go > 0) {
        g.fillStyle = blend('#030202', '#ead9b8', go);
        put(g, (q, gl) => q.fill(outline(gl)));
      }
      g.save();
      g.globalCompositeOperation = 'lighter';
      for (const m of people(f.seed)) {
        const lit = (f.p - m.at) * f.total + (f.p >= 1 ? e : 0);
        if (lit <= 0) continue;
        const on = ease(lit / 1.6),
          flare = 1 + 0.35 * Math.exp(-((lit - 1.3) ** 2) * 2.2);
        // Raised together, by the length of a forearm and no more: it stays a crowd of people holding candles.
        const t = clamp((e - 1.2 - m.late * 0.7) / 2.8),
          lift = t * t * t * (t * (6 * t - 15) + 10);
        const T = f.t + m.ph,
          arm = Math.sin(T * 0.55) * 5 * (0.5 + lift),
          sway = Math.sin(T * 1.3) * 0.045 + Math.sin(T * 2.9 + 1) * 0.025;
        const x = 960 + (m.x + arm) / m.d,
          y = HZ + (330 + m.h - 125 * m.up * lift) / m.d;
        const h =
            (62 * m.size * on * flare * (1 + 0.22 * lift) * (1 + 0.04 * Math.sin(T * 3.7))) / m.d ** 0.86,
          w = h * 0.5,
          s = h * 5.2;
        g.globalAlpha = on * (0.94 + 0.06 * Math.sin(T * 2.3)) * lerp(1, 0.72, clamp((m.d - 1) / 6));
        g.drawImage(halo, x - s / 2, y - h * 0.45 - s / 2, s, s);
        g.save();
        g.transform(1, 0, -sway * 2, 1, x, y);
        g.drawImage(flame, -w / 2, -h, w, h);
        g.restore();
      }
      g.restore();
    },
  };
}

// The dome: a night of blue mosaic with gold stars in rings, after the small chapels of Ravenna.
export function dome(): Scene {
  return {
    face: 'cinzel',
    cell: 0.72,
    colon: 0.34,
    size: 0.3,
    cy: 0.5,
    change: 600,
    front(g, f, put) {
      shade(
        g,
        'dome',
        `
vec4 sky(vec2 c,float e){ // what the picture is at one little stone: colour, and how much of it is gold
  float r=length(c),a=atan(c.x,c.y);vec3 b=mix(vec3(.030,.085,.30),vec3(.008,.022,.105),ss(.0,1.02,r));vec4 o=vec4(b,0.);
  for(int i=0;i<8;i++){float R0=.205+float(i)*.118,n=floor(R0*31.),s=a/6.28318*n+(mod(float(i),2.)*.5);float id=floor(s+.5);vec2 q=vec2((fract(s+.5)-.5)*6.28318*R0/n,r-R0);
    float order=(7.-float(i))/8.+h1(mod(id,n)+float(i)*31.+S)*.105,on=ss(order,order+.018,P*1.02);
    // none stands behind the numerals until they have gone; then those come out as well
    float ca=(id-mod(float(i),2.)*.5)/n*6.28318;vec2 ct=vec2(sin(ca),cos(ca))*R0;if(abs(ct.y)<.205&&abs(ct.x)<mix(.69,.86,N))on*=ss(1.2,3.4,e-R0);
    float t=atan(q.x,q.y),big=.041+.010*float(i%2),d=length(q)-big*(.56+.44*pow(abs(cos(t*4.)),1.6));
    if(d<0.)o=mix(o,vec4(1.,.76,.32,1.),on);if(length(q)<.0095)o=mix(o,vec4(1.,.95,.82,.8),on);}
  // the cross, with arms that widen, and the ring of light round it
  float k=ss(2.2,6.4,e-r*4.);vec2 q=c-vec2(0,-.0);
  float up=max(abs(q.x)-(.015+.125*abs(q.y-.055)),0.),ac=max(abs(q.y-.055)-(.015+.125*abs(q.x)),0.);
  bool cr=(up<=0.&&q.y<.265&&q.y>-.285)||(ac<=0.&&abs(q.x)<.215);
  if(r<.150+.23*ss(1.,6.,e)&&e>1.)o=mix(o,vec4(b*1.25,0.),ss(1.,3.,e));
  if(abs(r-.372)<.011)o=mix(o,vec4(1.,.78,.36,1.),k);
  if(abs(r-.345)<.007)o=mix(o,vec4(.93,.91,.86,.2),k);
  if(cr)o=mix(o,vec4(1.,.80,.38,1.),k);
  return o;}
vec3 pic(vec2 uv,vec2 p){
  float e=E,go=1.-ss(.3,2.4,e-length(p)*.7),w=.0118,r=length(p),j=floor(r/w),n=max(6.,floor(6.28318*(j+.5)*.84)),a=atan(p.x,p.y)/6.28318*n+h1(j)*7.;
  float i=floor(a);vec2 u=vec2(fract(a)-.5,fract(r/w)-.5);float rr=(j+.5)*w,an=(i+.5-h1(j)*7.)/n*6.28318;vec2 c=vec2(sin(an),cos(an))*rr;
  vec2 id=vec2(mod(i,n),j);float h=h2(id+S),h3=h2(id+77.);
  vec4 s=sky(mix(c,p,.82),e);
  // each stone is set by hand, so each leans its own way and answers the light at its own moment
  vec2 lean=vec2(h,h3)-.5;vec2 L=vec2(.34*sin(T*.10),.30+.12*cos(T*.07));
  float face=dot(lean,normalize(L-c*.9+.001))*1.5,gl=pow(clamp(.5+face,0.,1.),5.);
  float near=exp(-dot(c-L*.4,c-L*.4)*1.1);
  vec3 blue=s.rgb*(.58+.75*h)*(.62+.5*near)+vec3(.05,.12,.34)*gl*.30*near;
  vec3 gold=s.rgb*(.36+.40*h)+vec3(1.,.80,.42)*gl*(.75+.35*near);
  vec3 col=mix(blue,gold,s.a);
  float gap=max(abs(u.x),abs(u.y));vec3 lime=vec3(.030,.034,.055);
  // the numerals, in pale stones with a quiet field about them
  float m=mk(uv);col=mix(col,vec3(.010,.022,.085)*(.7+.6*h),ss(.03,.20,soft(uv,4.4))*go*.92);
  vec3 iv=vec3(1.,.93,.77)*(.86+.16*h)+vec3(.10)*gl;
  col=mix(col,iv,m*go);
  col=mix(col,mix(lime,col*.72,m*go),ss(.40,.48,gap));
  col+=vec3(1.,.72,.34)*ss(3.,9.,e)*.16*exp(-r*4.2);
  return col*(1.08-.42*r*r);
}`,
        f,
        solid(put),
        { color: '#060b22', ink: '#fff0c8' },
      );
    },
  };
}

// Coloured glass: not the window but the light from it, on a bare wall. A window far from its wall lays down only a
// blur; the time brings it into focus.
export function glass(): Scene {
  return {
    face: 'cinzel',
    cell: 0.72,
    colon: 0.34,
    size: 0.27,
    cy: 0.5,
    change: 600,
    front(g, f, put) {
      shade(
        g,
        'glass',
        `
// one tall light with a pointed head: how far inside it, below nought outside
float lancet(vec2 q,float w,float top){float s=top-w*1.55,x=abs(q.x);if(q.y<s)return min(w-x,q.y+.455);float R0=w*1.70;return R0-length(vec2(x+R0-w,q.y-s));}
vec3 glassy(vec2 c,float hgt,float n){
  // night at the foot, dusk above it, and gold only in the crown; here and there one that does not obey
  vec3 deep=vec3(.030,.075,.33),sky=vec3(.12,.33,.60),sea=vec3(.06,.27,.33),gold=vec3(.96,.60,.20),rose=vec3(.60,.15,.20),pale=vec3(1.,.86,.62);
  float k=h2(c*1.7+S);vec3 a=mix(deep,sky,ss(.45,1.,k));a=mix(a,sea,step(.80,h2(c*2.3+S+4.))*.8);
  float up=hgt+.30*(h2(c+S*3.)-.5);a=mix(a,mix(rose,deep,.25),ss(.48,.60,up)*.85);a=mix(a,gold,ss(.62,.74,up));a=mix(a,pale,ss(.84,1.,up));a=mix(a,pale,step(.965,h2(c*4.1+S)));
  return a*(.55+.85*h2(c*3.1+n));}
vec3 pic(vec2 uv,vec2 p){
  float x=abs(p.x),i=x<.150?0.:x<.450?1.:2.;vec2 q=vec2(p.x-sign(p.x)*i*.300,p.y);if(i<.5)q.x=p.x;
  float top=.462-.075*i,d=lancet(q,.128,top);if(d<0.)return vec3(0);
  // panes: leaning rows, broken by a line down the middle that wanders; the two sides answer each other
  float m=i<.5?abs(q.x):q.x*sign(p.x);vec2 g=vec2(m/.128,(q.y+.455)/.047);
  g.y+=(i<.5?.55:.42)*g.x*(mod(floor(g.y*.5),2.)<1.?1.:-1.)*.55;float row=floor(g.y),fy=fract(g.y);
  float cut=(i<.5?.52:0.)+.34*(h1(row+i*9.+S)-.5)+.30*(fy-.5)*(h1(row*3.+i+S)-.5);float col=step(cut,g.x);
  float lead=min(min(fy,1.-fy)*.047,abs(g.x-cut)*.128);lead=min(lead,d);if(i<.5)lead=min(lead,max(m,.0));
  vec3 c=glassy(vec2(row+i*13.,col),(q.y+.455)/.90,i);
  c*=.86+.28*no(q*vec2(60.,34.)+row*5.+col*9.);
  return c*ss(.0012,.0042,lead);
}`,
        f,
        (k) => put(k, (q, gl) => q.fill(outline(gl))),
        { color: '#17140f', ink: '#f6f0e2' },
        `
vec3 im(vec2 u,float l){return textureLod(I,u,l).rgb;}
vec3 pic(vec2 uv,vec2 p){
  float sharp=ss(1.2,7.5,E),go=1.-ss(.1,1.9,E);
  // how far out of focus: the window itself never moves
  float near=1.-pow(clamp(P,0.,1.),1.25),rad=mix(mix(.030,.125,near),mix(.0125,.0105,ss(7.,14.,E)),sharp);
  vec2 q=p;
  float turn=h2(gl_FragCoord.xy)*6.283;vec3 L=vec3(0);float lod=clamp(log2(rad*720.*.42),0.,5.);
  for(int i=0;i<28;i++){float r=sqrt((float(i)+.5)/28.),a=float(i)*2.39996+turn;vec2 u=(q+rad*r*vec2(cos(a),sin(a)))/vec2(R.x/R.y,1.)+.5;L+=im(u,lod)*step(abs(u.x-.5),.5)*step(abs(u.y-.5),.5);}
  L/=28.;
  // leaves or cloud somewhere outside: it is never quite still
  float cloud=.90+.10*sin(T*.21+S)*sin(T*.13+2.);
  float wall=.93+.10*(fb(p*vec2(5.,6.)+S)-.5)+.05*(no(p*420.)-.5)+.05*(no(p*vec2(38.,90.)+S)-.5);
  vec3 plaster=vec3(.070,.064,.060)*(1.-.35*dot(p*vec2(.7,1.),p*vec2(.7,1.)));
  float amount=mix(mix(.42,.95,ss(0.,1.,P)),1.12,sharp);
  vec3 c=(plaster+L*amount*cloud)*wall;
  float m=mk(uv);c*=1.-.42*ss(0.,.55,soft(uv,4.2))*go;c=mix(c,vec3(.965,.94,.885),m*go);
  return c;
}`,
      );
    },
  };
}
