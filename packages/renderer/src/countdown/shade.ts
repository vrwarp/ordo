import { type Ctx, clamp, type Glyph, H, outline, sheet, W } from './draw.ts';
import type { Frame, PutNumerals } from './scene.ts';

/**
 * The pictures of a countdown that a shader makes (design/38), at two thirds of the size: a scene writes `pic(uv, p)`,
 * and has P the share of the time gone, T seconds for what drifts, E seconds since zero, S a seed, N one when there are
 * hours, and M the numerals in white, with ever softer copies of them. `finish` is a second pass over the first (I).
 */
const SW = 1280;
const SH = 720;
const HEAD = `#version 300 es
precision highp float; uniform vec2 R; uniform float P,T,E,S,N; uniform sampler2D M,I; out vec4 o; float aux=1.;
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float h2(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float no(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+1.),f.x),f.y);}
float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*no(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
float ss(float a,float b,float x){return smoothstep(a,b,x);}
float mk(vec2 uv){return ss(.3,.7,textureLod(M,uv,0.).r);}
float soft(vec2 uv,float l){return textureLod(M,uv,l).r;}
`;
const TAIL = `
void main(){vec2 uv=gl_FragCoord.xy/R,p=(uv-.5)*vec2(R.x/R.y,1.);vec3 c=max(pic(uv,p),0.);o=vec4(c+(h2(gl_FragCoord.xy+fract(T)*61.)-.5)/160.,aux);}`;
const VERTEX =
  '#version 300 es\nvoid main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0,1);}';
const UNIFORMS = ['R', 'P', 'T', 'E', 'S', 'M', 'N', 'I'] as const;

type Program = { p: WebGLProgram; u: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> };
type Gl = { gl: WebGL2RenderingContext; mask: WebGLTexture; first: WebGLTexture; frame: WebGLFramebuffer };

const canvas = sheet(SW, SH);
/**
 * The numerals for M. In memory, not on the graphics card, so what the shader gets is always what was just drawn: a
 * copy that came one picture late would leave the time before it in the picture that must have none.
 */
const maskSheet = sheet(SW, SH).getContext('2d', { willReadFrequently: true })!;
const programs = new Map<string, Program>();
let state: Gl | null | undefined;

function start(): Gl | null {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!gl) return null;
  gl.bindVertexArray(gl.createVertexArray());
  const texture = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const first = texture();
  gl.texStorage2D(gl.TEXTURE_2D, 8, gl.RGBA8, SW, SH);
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, first, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const mask = texture();
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  return { gl, mask, first, frame };
}

function program(gl: WebGL2RenderingContext, key: string, body: string): Program {
  let made = programs.get(key);
  if (made) return made;
  const p = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, HEAD + body + TAIL],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(p, shader);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost())
    throw new Error(`countdown shader ${key}: ${gl.getProgramInfoLog(p)?.slice(0, 200) ?? ''}`);
  const u = Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(p, n)])) as Program['u'];
  made = { p, u };
  programs.set(key, made);
  return made;
}

/**
 * Draws a shader's picture onto `to`; `numerals` draws them in white. Without WebGL 2 it is `ground` with the numerals
 * plain on it, so the time is there on every computer.
 */
export function shade(
  to: Ctx,
  key: string,
  body: string,
  f: Frame,
  numerals: (g: Ctx) => void,
  ground: { color: string; ink: string },
  finish?: string,
): void {
  if (state === undefined) state = start();
  if (!state || state.gl.isContextLost()) {
    to.fillStyle = ground.color;
    to.fillRect(0, 0, W, H);
    to.save();
    to.globalAlpha = 1 - clamp(f.since / 2000);
    to.fillStyle = to.strokeStyle = ground.ink;
    numerals(to);
    to.restore();
    return;
  }
  const { gl, mask, first, frame } = state;
  const k = maskSheet;
  k.setTransform(1, 0, 0, 1, 0, 0);
  k.fillStyle = '#000';
  k.fillRect(0, 0, SW, SH);
  k.setTransform(SW / W, 0, 0, SH / H, 0, 0);
  k.fillStyle = k.strokeStyle = '#fff';
  numerals(k);
  gl.viewport(0, 0, SW, SH);
  gl.bindTexture(gl.TEXTURE_2D, mask);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, k.canvas);
  gl.generateMipmap(gl.TEXTURE_2D);
  const pass = (name: string, code: string) => {
    const { p, u } = program(gl, name, code);
    gl.useProgram(p);
    gl.uniform1i(u.M, 0);
    gl.uniform1i(u.I, 1);
    gl.uniform2f(u.R, SW, SH);
    gl.uniform1f(u.P, clamp(f.p));
    gl.uniform1f(u.T, f.t);
    gl.uniform1f(u.E, f.since / 1000);
    gl.uniform1f(u.N, f.slots.length > 5 ? 1 : 0);
    gl.uniform1f(u.S, (f.seed * 17.31) % 97);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  if (finish) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    pass(key, body);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, first);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE0);
    pass(`${key}.finish`, finish);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  } else pass(key, body);
  to.drawImage(canvas, 0, 0, W, H);
}

/** The numerals filled, for `shade`. */
export const solid =
  (put: PutNumerals) =>
  (g: Ctx): void =>
    put(g, (q: Ctx, glyph: Glyph) => q.fill(outline(glyph)));
