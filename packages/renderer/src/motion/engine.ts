import { BLENDS } from './blends.ts';
import { FINISHES } from './finishes.ts';
import { LIGHTS } from './lights.ts';
import { programKeys, programSource } from './program.ts';
import { SHADE_FADE, SHADES } from './shades.ts';
import { SYMBOL_STYLES } from './shapes.ts';
import { MOTION_DIVIDE, MOTION_HEIGHT, MOTION_START, MOTION_WIDTH } from './size.ts';
import type { MotionScene } from './spec.ts';

import { SWELL_DEFAULT } from './swell.ts';
import { roundOf } from './sways.ts';

/**
 * Draws generated backgrounds (design/32) with WebGL2, in a worker or a page: the layers one over another in
 * light (half floats) at a fraction of the size, then the last pass at full size onto the canvas. A frame depends
 * on the scene, the time and (when Swell is on) the current song level, so any screen draws the same picture at the
 * same time and one that starts late, skips frames or restarts is right at its next frame.
 */

/** Seconds a phase takes to go round at energy .53. Co-prime, so the whole picture does not come back for years. */
const PERIODS = [61, 73, 89, 97, 113, 79, 83, 101] as const;

/** Default openness level when a caller passes none (steady mid-level, design/32 §5.7). */
const LEVEL = SWELL_DEFAULT;
/** The most light any part of the picture gives, so white words on it always read (design/32 "Rules"). */
const CEILING = 0.18;

/**
 * Look 2 weighs its light, and draws the glow round what is bright, from a small copy of the picture and smaller ones of
 * that (mipmaps). The copy halves this often without a rest, so every graphics card makes the same of it.
 */
const SMALL = [160, 96, 5] as const;
/** The glow of look 2 is drawn at this part of the layers' size. */
const GLOW_DIVIDE = 4;

/** Look 2 has brighter lights: no part may grow bright or dark quickly, so at energy 1 its times are stretched by this. */
const PACE = 0.8;

/** `lively`: how far a plant, a cloth or a bird moves to each side, in heights of the picture (program.ts `SWAY`). */
const WANDER = 0.12;
/** `lively`: how far the view pans to each side along what is solid. */
const PAN = 0.26;
/** And how far in a second where it pans on and on, at energy 1. */
const PAN_ON = 0.07;

/** How often a grace note may pass, ms, and how many of those times one does. */
const GRACE_SLOT_MS = 47_000;
const GRACE_ODDS = 0.34;

/** Compiled programs kept: enough for the scenes of a service without building one twice. */
const PROGRAMS_KEPT = 48;

type Program = {
  key: string;
  program: WebGLProgram;
  shader: WebGLShader;
  /** Uniform locations by name; null until the program is linked and checked. */
  at: Record<string, WebGLUniformLocation> | null;
  bad: boolean;
  /** `step` has drawn with it: many drivers finish a program only when something is first drawn with it. */
  warm: boolean;
  used: number;
};
type Target = { texture: WebGLTexture; buffer: WebGLFramebuffer };

export type MotionEngineOpts = {
  width?: number;
  height?: number;
  divide?: number;
  /** Take a software WebGL too (tests, and drawing one still); otherwise a machine without a GPU gets no engine. */
  software?: boolean;
  /** How many programs to keep, `PROGRAMS_KEPT` without it. One picture can need 15 of them, so never fewer. */
  keep?: number;
  /**
   * The picture comes round again after this long, ms, without a seam: it begins as the still, at `MOTION_START`, and
   * everything makes whole rounds. Nothing passes: it would do so at the same place every time.
   */
  loop?: number;
  onError?: (message: string) => void;
  /** The GPU time of a frame of `scene`, ms, some frames after it was drawn, where the browser tells it. */
  onTime?: (scene: MotionScene, ms: number) => void;
};

export type MotionEngine = {
  /**
   * Starts the scene's programs and says whether it can be drawn without a wait. 'failed': the graphics driver
   * refused one, and the still stays. `wait` blocks until they are ready.
   */
  prepare(scene: MotionScene, wait?: boolean): 'ready' | 'compiling' | 'failed';
  /**
   * The next small piece of what `prepare` starts all at once, for an engine that must not keep others waiting for
   * the graphics card: it starts programs, never more than `inFlight` at the driver at a time, or draws one pixel
   * with a new one. Call it again once `busy()` is false. The pixel may land on the canvas: not for one people see.
   */
  step(scene: MotionScene, inFlight?: number): 'ready' | 'compiling' | 'failed';
  /** Draws the scene at `time` (ms) and optional swell `level` (0..1) onto the canvas. False when not ready or GPU lost. */
  draw(scene: MotionScene, time: number, level?: number): boolean;
  /** Fills the canvas with one colour, 0-255 each. */
  plain(rgb: readonly number[]): void;
  /**
   * Whether the GPU is still working on the last frame drawn. Never waits. The answer only changes between tasks
   * of the event loop, so it is asked once at the start of a tick.
   */
  busy(): boolean;
  /** How many programs it holds, for the tests. */
  held(): number;
  lost(): boolean;
  dispose(): void;
};

/** A repeatable random number, 0 to 1, from two whole numbers. */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b + 0x7f4a7c15) | 0, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** When the next passing thing of `seed` sets out after `time` (ms), to show one on purpose: the mixer, tests. */
export function nextGrace(seed: number, time: number): number {
  let slot = Math.floor(time / GRACE_SLOT_MS) + 1;
  while (hash(slot, seed) >= GRACE_ODDS) slot++;
  return (slot + 0.3) * GRACE_SLOT_MS;
}

/** The parts of EXT_disjoint_timer_query_webgl2 used here. */
type TimerExt = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };

const ZERO3 = new Float32Array(3);

/** An engine on `canvas`, or undefined where WebGL2 with half-float targets is missing. */
export function createMotionEngine(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  opts: MotionEngineOpts = {},
): MotionEngine | undefined {
  const width = opts.width ?? MOTION_WIDTH;
  const height = opts.height ?? MOTION_HEIGHT;
  const divide = opts.divide ?? MOTION_DIVIDE;
  const keep = opts.keep ?? PROGRAMS_KEPT;
  canvas.width = width;
  canvas.height = height;
  const ctx = (canvas as OffscreenCanvas).getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: !opts.software,
  });
  if (!ctx) return undefined;
  const gl: WebGL2RenderingContext = ctx;
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
    return undefined;
  const parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null;

  const vertex = gl.createShader(gl.VERTEX_SHADER)!;
  // One triangle that covers the picture.
  gl.shaderSource(
    vertex,
    `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0, 1); }`,
  );
  gl.compileShader(vertex);
  gl.bindVertexArray(gl.createVertexArray());

  const programs = new Map<string, Program>();
  let uses = 0;

  function want(key: string): Program {
    const have = programs.get(key);
    if (have) {
      have.used = ++uses;
      return have;
    }
    if (programs.size >= keep) {
      let oldest: Program | undefined;
      for (const p of programs.values()) if (!oldest || p.used < oldest.used) oldest = p;
      if (oldest) {
        gl.deleteProgram(oldest.program);
        gl.deleteShader(oldest.shader);
        programs.delete(oldest.key);
      }
    }
    const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
    const program = gl.createProgram();
    gl.shaderSource(shader, programSource(key));
    gl.compileShader(shader);
    gl.attachShader(program, vertex);
    gl.attachShader(program, shader);
    gl.linkProgram(program);
    const p: Program = { key, program, shader, at: null, bad: false, warm: false, used: ++uses };
    programs.set(key, p);
    return p;
  }

  /** Is the program's outcome known: true at once when it was asked before, else only without waiting. */
  function settled(p: Program, wait: boolean): boolean {
    if (p.at || p.bad) return true;
    if (!wait && parallel && !gl.getProgramParameter(p.program, parallel.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) {
      // A lost context reports every program as failed; that is not the program's fault.
      if (gl.isContextLost()) return false;
      p.bad = true;
      opts.onError?.(`${p.key}: ${(gl.getShaderInfoLog(p.shader) || 'did not link').slice(0, 300)}`);
      return true;
    }
    p.at = {};
    const n = gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p.program, i);
      const loc = info && gl.getUniformLocation(p.program, info.name);
      if (info && loc) p.at[info.name.replace('[0]', '')] = loc;
    }
    return true;
  }

  /** The programs of each scene seen, in drawing order: a scene is the same object for as long as it is shown. */
  const keysOf = new WeakMap<MotionScene, string[]>();
  function keys(s: MotionScene): string[] {
    let k = keysOf.get(s);
    if (!k) {
      k = programKeys(s);
      keysOf.set(s, k);
    }
    return k;
  }

  const layerW = Math.ceil(width / divide);
  const layerH = Math.ceil(height / divide);
  /** `levels`: 1, or with smaller copies of itself, each half the size of the one before. */
  function target(w = layerW, h = layerH, levels = 1): Target {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer };
  }
  /** The picture so far, and the other one a pass that reads it draws into; they change places after it. */
  let layers = target();
  let other = target();
  const small = target(...SMALL);
  /** One pixel: how strong the light is over the whole picture, and behind the words (program.ts `WEIGH`). */
  const weight = target(1, 1);
  const glowW = Math.ceil(layerW / GLOW_DIVIDE);
  const glowH = Math.ceil(layerH / GLOW_DIVIDE);
  const glow = target(glowW, glowH);
  gl.bindFramebuffer(gl.FRAMEBUFFER, layers.buffer);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost())
    return undefined;

  // The values of the frame being drawn.
  const phases = new Float32Array(PERIODS.length);
  /** Look 2: those of the light, which may have a pace of its own (lights.ts). */
  const own = new Float32Array(PERIODS.length);
  /** `lively`: how far the shadow is from where its recipe has it (`WANDER`). */
  const sway = new Float32Array(4);
  const sun = new Float32Array(3);
  const symbol = new Float32Array(3);
  const grace = new Float32Array(4);
  let level = LEVEL;
  let depth = 1;
  let resW = 1;
  let resH = 1;

  function use(key: string, s: MotionScene, amt = 1): Record<string, WebGLUniformLocation> | null {
    /* @hot */
    const p = want(key);
    if (!p.at) return null;
    const u = p.at;
    gl.useProgram(p.program);
    gl.uniform2f(u.uRes ?? null, resW, resH);
    if (u.uPh) gl.uniform1fv(u.uPh, s.look === 2 && key.startsWith('light/') ? own : phases);
    if (u.uP0) gl.uniform3fv(u.uP0, s.palette[0]);
    if (u.uP1) gl.uniform3fv(u.uP1, s.palette[1]);
    if (u.uP2) gl.uniform3fv(u.uP2, s.palette[2]);
    if (u.uP3) gl.uniform3fv(u.uP3, s.accent ?? ZERO3);
    if (u.uAcc) gl.uniform1f(u.uAcc, s.accent ? 1 : 0);
    if (u.uSun) gl.uniform3fv(u.uSun, sun);
    if (u.uSym) gl.uniform3fv(u.uSym, symbol);
    if (u.uLev) gl.uniform1f(u.uLev, level);
    if (u.uPlace) gl.uniform3fv(u.uPlace, s.place);
    if (u.uSway) gl.uniform4fv(u.uSway, sway);
    if (u.uDepth) gl.uniform1f(u.uDepth, depth);
    if (u.uCx) gl.uniform1f(u.uCx, s.x);
    if (u.uSeed) gl.uniform1i(u.uSeed, s.seed);
    if (u.uWords) gl.uniform2f(u.uWords, s.words[0], s.words[1]);
    if (u.uMirror) gl.uniform1i(u.uMirror, s.mirror);
    if (u.uCast) gl.uniform1i(u.uCast, s.shadow);
    if (u.uCore) gl.uniform1f(u.uCore, LIGHTS[s.light!]!.core ?? 1);
    if (u.uAlso) gl.uniform1i(u.uAlso, 1);
    if (u.uFlat) gl.uniform1f(u.uFlat, s.finish && FINISHES[s.finish]!.flat && s.finishAmt > 0.5 ? 1 : 0);
    if (u.uAmt) gl.uniform1f(u.uAmt, amt);
    if (u.uScale) gl.uniform1f(u.uScale, s.scale);
    if (u.uSwell) gl.uniform1f(u.uSwell, s.swell ? 1 : 0);
    return u;
  }

  /** How the graphics card itself puts a layer on the picture under it (blends.ts `gpu`). */
  function blend(mode: string): void {
    /* @hot */
    gl.enable(gl.BLEND);
    gl.blendEquation(mode === 'sub' ? gl.FUNC_REVERSE_SUBTRACT : gl.FUNC_ADD);
    if (mode === 'mul') gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    else if (mode === 'reveal') gl.blendFunc(gl.DST_COLOR, gl.ONE);
    else if (mode === 'screen') gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    else gl.blendFunc(gl.ONE, gl.ONE);
  }

  /** Sets how layer `k` goes onto the picture under it. True: it reads that picture and draws all of the other. */
  function meets(k: string, s: MotionScene): boolean {
    /* @hot */
    let mode: string | undefined;
    if (k.startsWith('shade/')) mode = s.shadeBlend;
    else if (k.startsWith('shape/')) mode = s.shapeBlend;
    else if (k.startsWith('dust/')) mode = s.dustBlend;
    const gpu = mode ? BLENDS[mode]!.gpu : undefined;
    // A blend that reads the picture below, and the haze over all of it.
    const reads = (!!mode && !gpu) || k.startsWith('haze/');
    if (reads || k.startsWith('field/')) gl.disable(gl.BLEND);
    else blend(gpu ?? (k.startsWith('symbol/') ? SYMBOL_STYLES[s.symbolStyle!]!.blend : 'add'));
    return reads;
  }

  /** The next pass reads the picture so far and draws the whole of the other. */
  function swap(): void {
    /* @hot */
    const below = layers;
    layers = other;
    other = below;
    onto(layers.buffer, layerW, layerH);
    gl.bindTexture(gl.TEXTURE_2D, below.texture);
  }

  /** Look 2: the next pass reads `t`, and `also` beside it. */
  function read(t: Target, also: Target | null = null): void {
    /* @hot */
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, also && also.texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.texture);
    if (t === small) gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** Sets where layer `k` is drawn, how it goes onto what is there, and what it reads. */
  function begin(k: string, s: MotionScene): void {
    /* @hot */
    if (k.startsWith('air')) {
      gl.disable(gl.BLEND);
      swap();
      read(other, glow);
    } else if (k.startsWith('shine')) {
      read(other, weight);
      blend('add');
      onto(layers.buffer, layerW, layerH);
    } else if (s.look === 2 && (k.startsWith('light/') || /^(small|weigh|glow)/.test(k))) {
      gl.disable(gl.BLEND);
      if (k.startsWith('light/')) {
        // Drawn alone first; `shine` puts it on the picture.
        onto(other.buffer, layerW, layerH);
      } else if (k.startsWith('small/')) {
        read(k.startsWith('small/light') ? other : layers);
        onto(small.buffer, SMALL[0], SMALL[1]);
      } else {
        read(small);
        if (k.startsWith('glow')) onto(glow.buffer, glowW, glowH);
        else onto(weight.buffer, 1, 1);
      }
    } else if (meets(k, s)) swap();
  }

  function onto(buffer: WebGLFramebuffer | null, w: number, h: number): void {
    /* @hot */
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.viewport(0, 0, w, h);
    resW = w;
    resH = h;
  }

  const loop = opts.loop;
  /** How much of the loop is over at `time`, 0 to 1. */
  const gone = (time: number) => (time - MOTION_START) / loop!;
  /** How far a view that pans on and on has gone at `time`, and it comes round again after `round`. */
  function panned(time: number, slow: number, round: number): number {
    const a = PAN_ON / slow / 1000;
    if (!loop) return (time * a) % round;
    // A wall is too long to go round in time: the view goes there and back.
    const rounds = Math.round((loop * a) / round);
    const on = rounds ? rounds * round * gone(time) : PAN * Math.sin(2 * Math.PI * gone(time));
    return (((MOTION_START * a) % round) + on + round) % round;
  }

  /** The phases at `time`. Look 2 never lets one be quite 0, by which its noise knows what stands still (common.ts `vn`). */
  function turn(to: Float32Array, time: number, speed: number, least = 0): void {
    for (let i = 0; i < PERIODS.length; i++) {
      const period = PERIODS[i]! * 1000 * speed;
      let at = (time % period) / period;
      if (loop)
        at = ((MOTION_START % period) / period + Math.max(1, Math.round(loop / period)) * gone(time)) % 1;
      to[i] = Math.max(at, least);
    }
  }

  function place(s: MotionScene, time: number, lev: number): void {
    level = lev >= 0 ? Math.min(lev, 1) : 0;
    const slow = s.speed !== undefined ? 2.0 - s.speed * 1.65 : 1.8 - 0.8 * s.energy;
    if (s.look === 2) {
      turn(phases, time, PACE * slow, 1e-6);
      turn(own, time, (LIGHTS[s.light ?? '']?.pace ?? PACE) * slow, 1e-6);
    } else {
      const speed = s.speed !== undefined ? 2.0 - s.speed * 1.68 : 1.5 - s.energy * 0.95;
      turn(phases, time, speed);
    }
    const x = s.sun * 2 - 1;
    if (s.light) sun.set(LIGHTS[s.light]!.sun(x, 1 - x * x, s.x));
    else sun.set([x * 0.6, 0.3, 0]);
    if (s.look === 2) {
      // A mirror that shows the right half twice (common.ts `pos`: sides, quarters, both) shows the light too.
      if (s.mirror >= 2 && s.mirror <= 4) sun[0] = Math.abs(sun[0]!);
      // A light that would stand behind the words stands above them, or below them if it is nearer to that. What lies
      // right in their middle is a wide glow or a ring, and stays; between the two it goes over smoothly.
      const mid = s.words[0] * 0.637;
      const y = sun[1]!;
      const to = y > mid ? Math.max(y, Math.min(mid + 0.28, 0.42)) : Math.min(y, Math.max(mid - 0.23, -0.24));
      const far = Math.min(Math.abs(y - mid) / 0.09, 1);
      const up = (to - y) * far * far * (3 - 2 * far) * s.words[1];
      sun[1] = y + up;
      // The sun over the plain stands that much higher in its own measure (lights.ts `hill`).
      sun[2]! += up * 24;
      // Two rates that do not meet for a long time, whole numbers of a period, so that it closes on itself.
      const wave = (i: number, n: number) => Math.sin(2 * Math.PI * phases[i]! * n);
      sway[0] = WANDER * (0.7 * wave(5, 9) + 0.3 * wave(6, 14));
      sway[1] = WANDER * wave(7, 8);
      sway[3] = s.pan ? roundOf(s.shade!) * Math.max(s.place[2], 1) : 0;
      sway[2] = s.pan ? s.pan * panned(time, slow, sway[3]!) : PAN * wave(5, 3);
    }
    depth = s.shade ? (1 - (SHADES[s.shade]!.fade ?? SHADE_FADE) * level) * s.shadeAmt : 1;
    // On the plain the symbol stands on the low hill, as high as the ground's own distance makes it.
    if (s.onHill && s.y === undefined) symbol.set([s.x, -0.2 + 0.045 - 0.5 / 6, (3.3 * 0.5) / 6]);
    else {
      const h = s.height ?? 0.46;
      symbol.set([s.x, s.y ?? (s.look === 2 ? -h * 0.52 : -0.24), h]);
    }
    // A grace note belongs to a slot of time that only counts up, so its order never comes back.
    grace[3] = 0;
    if (s.grace && !loop) {
      const slot = Math.floor(time / GRACE_SLOT_MS);
      const v = (time / GRACE_SLOT_MS - slot - 0.3) / 0.4;
      if (v > 0 && v < 1 && hash(slot, s.seed) < GRACE_ODDS)
        grace.set([hash(slot, s.seed + 1), hash(slot, s.seed + 2), v, Math.sin(Math.PI * v) ** 2]);
    }
  }

  let query: WebGLQuery | null = null;
  let timed: MotionScene | null = null;
  /** Reads the last timed frame; true when a new one may be timed. */
  function readTimer(): boolean {
    if (!timer) return false;
    if (!query) return true;
    if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return false;
    if (!gl.getParameter(timer.GPU_DISJOINT_EXT) && timed)
      opts.onTime?.(timed, (gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6);
    gl.deleteQuery(query);
    query = null;
    return true;
  }

  let fence: WebGLSync | null = null;
  function mark(): void {
    if (fence) gl.deleteSync(fence);
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }

  function layerAmt(k: string, s: MotionScene): number {
    if (k.startsWith('light/')) return s.lightAmt;
    if (k.startsWith('shade/')) return s.shadeAmt;
    if (k.startsWith('shape/')) return s.shapeAmt;
    if (k.startsWith('dust/')) return s.dustAmt;
    if (k.startsWith('symbol/')) return s.symbolAmt;
    if (k.startsWith('haze/')) return s.finishAmt;
    return 1;
  }

  function draw(s: MotionScene, time: number, lev = LEVEL): boolean {
    const ks = keys(s);
    for (const k of ks) if (!programs.get(k)?.at) return false;
    if (gl.isContextLost()) return false;
    const timing = readTimer();
    if (timing) {
      query = gl.createQuery();
      timed = s;
      if (query) gl.beginQuery(timer!.TIME_ELAPSED_EXT, query);
    }
    place(s, time, lev);
    onto(layers.buffer, layerW, layerH);
    gl.bindTexture(gl.TEXTURE_2D, null);
    for (const k of ks) {
      if (k.startsWith('finish')) break;
      if (k.startsWith('grace/') && !grace[3]) continue;
      const amt = layerAmt(k, s);
      // In Look 2 `light/` feeds `small/light -> weigh -> shine`, so keep it running (multiplying by 0).
      if (amt <= 0 && !k.startsWith('field/') && !(s.look === 2 && k.startsWith('light/'))) continue;
      begin(k, s);
      const u = use(k, s, amt)!;
      if (k.startsWith('dust/')) {
        const dens =
          s.density !== undefined
            ? (0.08 + 0.95 * s.density) * (0.65 + 0.55 * level)
            : (0.18 + 0.85 * level) * (0.7 + 0.3 * s.energy);
        gl.uniform1f(u.uDens ?? null, dens);
      } else if (k.startsWith('grace/')) gl.uniform4fv(u.uGr ?? null, grace);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.disable(gl.BLEND);
    onto(null, width, height);
    read(layers);
    const u = use(ks[ks.length - 1]!, s, s.finishAmt)!;
    gl.uniform1f(u.uCeil ?? null, CEILING * 0.955);
    gl.uniform1f(u.uZone ?? null, s.words[1]);
    if (u.uTone) gl.uniform1f(u.uTone, s.lightTone ? 1 : 0);
    gl.uniform1f(u.uGrain ?? null, Math.floor(time / 40) % 4096);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (timing && query) gl.endQuery(timer!.TIME_ELAPSED_EXT);
    mark();
    return true;
  }

  /** Draws one pixel with a program, set up as `draw` does it: a driver makes its code for just that. */
  function warm(p: Program, s: MotionScene): void {
    onto(layers.buffer, layerW, layerH);
    if (p.key.startsWith('finish')) {
      gl.disable(gl.BLEND);
      onto(null, width, height);
      gl.bindTexture(gl.TEXTURE_2D, other.texture);
    } else begin(p.key, s);
    gl.useProgram(p.program);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    p.warm = true;
    mark();
  }

  return {
    prepare(s, wait = false) {
      let all = true;
      let bad = false;
      for (const k of keys(s)) {
        const p = want(k);
        if (!settled(p, wait)) all = false;
        else if (p.bad) bad = true;
      }
      return bad ? 'failed' : all ? 'ready' : 'compiling';
    },
    step(s, inFlight = 1) {
      const ks = keys(s);
      // The scene's programs count as used now, so that starting its next one throws none of them away.
      for (const k of ks) if (programs.has(k)) want(k);
      // One started for another scene is at the driver as well.
      let waiting = 0;
      for (const p of programs.values()) if (!settled(p, false)) waiting++;
      let cold: Program | undefined;
      let missing = false;
      for (const k of ks) {
        const p = programs.get(k);
        if (p?.bad) return 'failed';
        if (!p?.at) missing = true;
        else if (!p.warm) cold ??= p;
      }
      if (cold) {
        warm(cold, s);
        return 'compiling';
      }
      if (!missing) return 'ready';
      for (const k of ks)
        if (waiting < inFlight && !programs.has(k)) {
          want(k);
          waiting++;
          // The driver starts on it now, not with the next picture.
          mark();
        }
      return 'compiling';
    },
    draw,
    plain(rgb) {
      onto(null, width, height);
      gl.disable(gl.BLEND);
      gl.clearColor(rgb[0]! / 255, rgb[1]! / 255, rgb[2]! / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      mark();
    },
    busy() {
      if (!fence) return false;
      if (!gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.UNSIGNALED) return true;
      gl.deleteSync(fence);
      fence = null;
      return false;
    },
    held: () => programs.size,
    lost: () => gl.isContextLost(),
    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
