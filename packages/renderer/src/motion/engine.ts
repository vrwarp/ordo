import { BLENDS } from './blends.ts';
import { FINISHES } from './finishes.ts';
import { LIGHTS } from './lights.ts';
import { programKeys, programSource } from './program.ts';
import { SHADE_FADE, SHADES } from './shades.ts';
import { SYMBOL_STYLES } from './shapes.ts';
import { MOTION_DIVIDE, MOTION_HEIGHT, MOTION_WIDTH } from './size.ts';
import type { MotionScene } from './spec.ts';

/**
 * Draws generated backgrounds (design/32) with WebGL2, in a worker or a page: the layers one over another in
 * light (half floats) at a fraction of the size, then the last pass at full size onto the canvas. A frame depends
 * on the scene and the time alone, so any screen draws the same picture at the same time and one that starts late,
 * skips frames or restarts is right at its next frame.
 */

/** Seconds a phase takes to go round at energy .53. Co-prime, so the whole picture does not come back for years. */
const PERIODS = [61, 73, 89, 97, 113, 79, 83, 101] as const;

/**
 * How bright and full the picture is, 0 to 1. The first version keeps it fixed, between a verse and a chorus;
 * later it follows the song (design/32 "The swell").
 */
const LEVEL = 0.5;
/** The most light any part of the picture gives, so white words on it always read (design/32 "Rules"). */
const CEILING = 0.18;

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
  /** How many programs to keep, `PROGRAMS_KEPT` without it. */
  keep?: number;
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
  /** Draws the scene at `time` (ms) onto the canvas. False when it is not ready or the GPU is gone. */
  draw(scene: MotionScene, time: number): boolean;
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
  function target(): Target {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, layerW, layerH);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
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
  gl.bindFramebuffer(gl.FRAMEBUFFER, layers.buffer);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost())
    return undefined;

  // The values of the frame being drawn.
  const phases = new Float32Array(PERIODS.length);
  const sun = new Float32Array(3);
  const symbol = new Float32Array(3);
  const grace = new Float32Array(4);
  let depth = 1;
  let resW = 1;
  let resH = 1;

  function use(key: string, s: MotionScene): Record<string, WebGLUniformLocation> | null {
    /* @hot */
    const p = want(key);
    if (!p.at) return null;
    const u = p.at;
    gl.useProgram(p.program);
    gl.uniform2f(u.uRes ?? null, resW, resH);
    if (u.uPh) gl.uniform1fv(u.uPh, phases);
    if (u.uP0) gl.uniform3fv(u.uP0, s.palette[0]);
    if (u.uP1) gl.uniform3fv(u.uP1, s.palette[1]);
    if (u.uP2) gl.uniform3fv(u.uP2, s.palette[2]);
    if (u.uSun) gl.uniform3fv(u.uSun, sun);
    if (u.uSym) gl.uniform3fv(u.uSym, symbol);
    if (u.uLev) gl.uniform1f(u.uLev, LEVEL);
    if (u.uDepth) gl.uniform1f(u.uDepth, depth);
    if (u.uCx) gl.uniform1f(u.uCx, s.x);
    if (u.uSeed) gl.uniform1i(u.uSeed, s.seed);
    if (u.uMirror) gl.uniform1i(u.uMirror, s.mirror);
    if (u.uCast) gl.uniform1i(u.uCast, s.shadow);
    if (u.uFlat) gl.uniform1f(u.uFlat, s.finish && FINISHES[s.finish]!.flat ? 1 : 0);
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

  function onto(buffer: WebGLFramebuffer | null, w: number, h: number): void {
    /* @hot */
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.viewport(0, 0, w, h);
    resW = w;
    resH = h;
  }

  function place(s: MotionScene, time: number): void {
    const speed = 1.5 - s.energy * 0.95;
    for (let i = 0; i < PERIODS.length; i++) {
      const period = PERIODS[i]! * 1000 * speed;
      phases[i] = (time % period) / period;
    }
    const x = s.sun * 2 - 1;
    if (s.light) sun.set(LIGHTS[s.light]!.sun(x, 1 - x * x, s.x));
    else sun.set([x * 0.6, 0.3, 0]);
    depth = s.shade ? 1 - (SHADES[s.shade]!.fade ?? SHADE_FADE) * LEVEL : 1;
    // On the plain the symbol stands on the low hill, as high as the ground's own distance makes it.
    if (s.onHill && s.y === undefined) symbol.set([s.x, -0.2 + 0.045 - 0.5 / 6, (3.3 * 0.5) / 6]);
    else symbol.set([s.x, s.y ?? -0.24, s.height ?? 0.46]);
    // A grace note belongs to a slot of time that only counts up, so its order never comes back.
    grace[3] = 0;
    if (s.grace) {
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

  function draw(s: MotionScene, time: number): boolean {
    const ks = keys(s);
    for (const k of ks) if (!programs.get(k)?.at) return false;
    if (gl.isContextLost()) return false;
    const timing = readTimer();
    if (timing) {
      query = gl.createQuery();
      timed = s;
      if (query) gl.beginQuery(timer!.TIME_ELAPSED_EXT, query);
    }
    place(s, time);
    onto(layers.buffer, layerW, layerH);
    gl.bindTexture(gl.TEXTURE_2D, null);
    for (const k of ks) {
      if (k.startsWith('finish')) break;
      if (k.startsWith('grace/') && !grace[3]) continue;
      const reads = meets(k, s);
      if (reads) swap();
      const u = use(k, s)!;
      if (k.startsWith('dust/'))
        gl.uniform1f(u.uDens ?? null, (0.18 + 0.85 * LEVEL) * (0.7 + 0.3 * s.energy));
      else if (k.startsWith('grace/')) gl.uniform4fv(u.uGr ?? null, grace);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (reads) gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.disable(gl.BLEND);
    onto(null, width, height);
    gl.bindTexture(gl.TEXTURE_2D, layers.texture);
    const u = use(ks[ks.length - 1]!, s)!;
    gl.uniform1f(u.uCeil ?? null, CEILING * 0.955);
    gl.uniform1f(u.uZone ?? null, 1);
    gl.uniform1f(u.uGrain ?? null, Math.floor(time / 40) % 4096);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (timing && query) gl.endQuery(timer!.TIME_ELAPSED_EXT);
    mark();
    return true;
  }

  /** Draws one pixel with a program, set up as `draw` does it: a driver makes its code for just that. */
  function warm(p: Program, s: MotionScene): void {
    let reads = true;
    if (p.key.startsWith('finish')) {
      gl.disable(gl.BLEND);
      onto(null, width, height);
    } else {
      reads = meets(p.key, s);
      onto(layers.buffer, layerW, layerH);
    }
    gl.bindTexture(gl.TEXTURE_2D, reads ? other.texture : null);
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
