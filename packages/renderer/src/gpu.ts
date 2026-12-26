import {
  type Compositor,
  type FrameInputs,
  MAX_VIDEO_SLOTS,
  UploadMeter,
  opaqueFrom,
  opaqueLive,
  sceneVideoPresent,
} from './compositor.ts';
import { GpuParts, PART_SHADER } from './gpu-parts.ts';
import type { PartSet } from './parts.ts';
import { PLANE_FLAGS, PLANE_HAS_OVER, PLANE_VIDEO, planeForward } from './scene.ts';
import {
  type LayerStack,
  SRC_BITMAP,
  SRC_EMPTY,
  SRC_SCENE,
  SRC_VIDEO,
  type Stack,
  type StackContent,
  LAYER_INDEX,
  drawnPx,
  fitRect,
} from './stacks.ts';
import { flipDue } from './timing.ts';
import { FX_PAIR_WGSL, FX_WGSL, fxDir, fxKind, fxProgress } from './transition-fx.ts';

/**
 * WebGPU compositor. Every pipeline, the sampler, uniform buffer, layer textures (two per layer, at
 * output resolution) and every bind group over those textures are created at startup. The frame path
 * writes into a pre-allocated Float32Array and mutates pre-allocated descriptors.
 *
 * Unavoidable per-frame objects come from the WebGPU API itself: the command encoder, the canvas texture
 * view, and, for video and scenes, the GPUExternalTexture imported from the latest VideoFrame plus its bind
 * group.
 *
 * Every draw is a fullscreen triangle cut by a scissor rect to what its sources can cover; the fragment
 * shader masks each source to its rect (device px). A bitmap is full-frame or a tight sprite (design/27
 * §7.3): it is uploaded into its layer texture at its frame offset, so a texture is sampled in frame
 * coordinates and only its sprite's rect of it is ever read (no clear before a sub-rect copy); a fitted
 * video maps the fragment into its rect. Colours are premultiplied; blending is "over" (one,
 * one-minus-src-alpha), except for a full-frame opaque bitmap at full weight, which the replace pipeline
 * writes without blending; the layers under it are not drawn. A crossfade draws the outgoing and incoming
 * stacks in one pass with mix(a, b, t), which is exact for any alpha.
 *
 * Uploads (design/27 §7.3) never run in `draw`: what a frame samples is uploaded before it, the rest after
 * its submit, in horizontal strips within a per-frame budget (bytes, and CPU time spent in the copies), so
 * a 4K upload is spread over frames and never stalls one. A flip that is due before its content is uploaded
 * (`uploadDue`) spends only the time budget: what is left in one go while the frame's copies so far say it
 * ends within it. A stack is ready (`Stack.ready`) only once all of it is uploaded; a flip to it waits
 * until then and the previous picture stays.
 *
 * Source kinds (design/27 §7.2): t a bitmap texture, e a full-frame video (external texture), v a scene
 * (SRC_SCENE): the base texture, the slot's video drawn through the stack's plane (scene.ts) only while
 * the "video present" bit is set, then the over texture. Singles t e v, pairs tt te tv et ee ev vt ve vv,
 * the test-pixel solid and the opaque single t (replace) make 14 pipelines, all compiled before the
 * compositor is ready. A scene's
 * `over` textures (two full-frame textures per layer) are allocated when the first scene with an over is
 * offered (`prepare`), never on a flip; until then a 1x1 transparent texture is bound. A slot without a
 * frame of the stack's generation binds a 1x1 placeholder VideoFrame made at startup; the bit, not the
 * frame's alpha, decides whether it is sampled.
 *
 * An in-place fade (a slide's late parts, design/14 "Late units", `LayerStack.incoming`) uploads the fresh copy
 * into a third texture of its layer (`fade`, made when the first such refresh is offered, +33 MB at 4K), in
 * strips like armed content, and draws it over the live copy with the pair pipeline (tt) while it fades. When it
 * ends (or a GO ends it), the live stack takes that copy with its version, and its texture gets it by a GPU copy
 * from the fade texture (`copyTextureToTexture`), never a second upload.
 */

const UNIFORM_SLOT_BYTES = 256;
const UNIFORM_SLOT_FLOATS = UNIFORM_SLOT_BYTES / 4;
/**
 * struct U { rectA, rectB, p, color, planeA: array<vec4f, 4>, planeB: array<vec4f, 4>, overA, overB }:
 * 14 x vec4f. rectA/B: the source's rect (a bitmap's or a scene base's sprite rect, a fitted video);
 * overA/B: a scene's over rect. p: x the crossfade mix, y the alpha, z/w the composite scale of source A/B (a
 * bitmap's `Stack.scale`; 1 otherwise).
 */
export const UNIFORM_SIZE = 256;
/** Float offsets inside a layer's uniform slot. */
export const U_RECT_A = 0;
export const U_RECT_B = 4;
export const U_P = 8;
export const U_COLOR = 12;
export const U_PLANE_A = 16;
export const U_PLANE_B = 32;
export const U_OVER_A = 48;
export const U_OVER_B = 52;
/** How a slide gives way to the next (transition-fx.ts): kind, direction, progress; then the frame's size. */
export const U_FX = 56;
const TEST_SLOT = 5;
/** Slots of the slide's own picture under its moving parts, one a stack. */
const COMPOSE_SLOT = 6;
const SLOTS = 8;

/** Source kinds, in pipeline index order: single k, pair ka * 3 + kb. */
type SrcKind = 't' | 'e' | 'v';
const KINDS: readonly SrcKind[] = ['t', 'e', 'v'];
const K_T = 0;
const K_E = 1;
const K_V = 2;
/** Bindings a source of each kind takes (v: base, over, video). */
const BINDINGS = [1, 1, 3];
/** The ext slot of the placeholder VideoFrame (after the real video slots). */
const PLACEHOLDER = MAX_VIDEO_SLOTS;

/** Pipeline labels in compile order: 3 singles, 9 pairs, solid, and the opaque single t (no blending). */
export const PIPELINES: readonly string[] = [
  ...KINDS.map((k) => `single-${k}`),
  ...KINDS.flatMap((a) => KINDS.map((b) => `pair-${a}${b}`)),
  'solid',
  'replace-t',
  'part',
];

/**
 * Default upload budget per frame (design/27 §7.3, §13): armed content is copied in strips of at most this
 * many bytes a frame (8 MiB, whatever the output's size: a 4K frame, 33.2 MB, takes four frames), and no
 * further strip once the copies of this frame took UPLOAD_BUDGET_MS of the render worker's time. A flip
 * already due (late content: a GO to a cue that was not armed) is held to the time alone (`uploadDue`):
 * its first copy of a frame is one such strip, which times the copies, and the rest follows in one go when
 * that cost says it ends within the time budget, else as many rows as do. At about 2 ms a strip, 1080p,
 * 1920x1200 (9.2 MB) and 2560x1440 (14.7 MB) flip on the frame they arrive, as before strips; 4K in two.
 * Tuned from venue measurements (bench/gpu-venue.ts).
 */
export const UPLOAD_BUDGET_BYTES = 8 * 1024 * 1024;
export const UPLOAD_BUDGET_MS = 4;

/** How `ensureUploaded` copies: whole, in a strip of the frame's budget, or as a due flip (`dueRows`). */
type UploadMode = 0 | 1 | 2;
const UP_WHOLE = 0;
const UP_STRIPS = 1;
const UP_DUE = 2;

/** Draws the middle of a video frame onto one pixel (`sampleFrame`). */
const SAMPLE_FRAME = /* wgsl */ `
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var tex: texture_external;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1., 3., i == 1u), select(-1., 3., i == 2u), 0., 1.);
}
@fragment fn fs() -> @location(0) vec4f {
  return vec4f(textureSampleBaseClampToEdge(tex, smp, vec2f(.5)).rgb, 1.);
}`;

const COMMON = /* wgsl */ `
struct U {
  rectA: vec4f,
  rectB: vec4f,
  p: vec4f,
  color: vec4f,
  planeA: array<vec4f, 4>,
  planeB: array<vec4f, 4>,
  overA: vec4f,
  overB: vec4f,
  fx: vec4f,
  size: vec4f,
};
@group(0) @binding(0) var<uniform> u: U;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pos[i], 0.0, 1.0);
}

fn uvIn(pos: vec2f, r: vec4f) -> vec3f {
  let uv = (pos - r.xy) / max(r.zw, vec2f(1.0));
  let inside = select(0.0, 1.0, all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)));
  return vec3f(clamp(uv, vec2f(0.0), vec2f(1.0)), inside);
}

// A layer texture holds its content at its frame position: sampled in frame coordinates, masked to the
// content's rect by the caller (a texel centre maps to itself, so nothing outside the rect is filtered in).
fn frameUv(pos: vec2f, t: texture_2d<f32>) -> vec2f {
  return pos / vec2f(textureDimensions(t));
}

// A bitmap uploaded at its frame offset r.xy and drawn sc times its size (r.zw is the drawn size; B1 pictures
// decoded at 1920 on a wider window, Q110.c): the texture point of pos, clamped to the bitmap's texel centres so
// the linear sample never reads past its edge (the texture is not cleared outside it). At sc 1 a fragment centre
// inside the rect maps to itself (frameUv), so a 1:1 bitmap samples exactly as before.
fn bitmapUv(pos: vec2f, r: vec4f, sc: f32, t: texture_2d<f32>) -> vec2f {
  let s = max(sc, 1.0);
  let size = max(r.zw / s, vec2f(1.0));
  let p = clamp((pos - r.xy) / s, vec2f(0.5), max(size - vec2f(0.5), vec2f(0.5)));
  return (r.xy + p) / vec2f(textureDimensions(t));
}
`;

/**
 * The plane of a scene (scene.ts, PLANE_FLOATS floats as 4 x vec4f: [a b c d] [e f u0 v0] [u1 v1 mask rx]
 * [ry opacity aa flags]), the same maths as planeSample: returns the video UV at device point `pos` and
 * its weight (mask coverage within the source, anti-aliased over `aa` device px, times opacity).
 */
const PLANE = /* wgsl */ `
fn ramp(d: f32, w: f32) -> f32 {
  if (w <= 0.0) { return select(0.0, 1.0, d >= 0.0); }
  return clamp(d / w + 0.5, 0.0, 1.0);
}

fn ellipseCov(p: vec2f, o: vec2f, r: vec2f, m: vec4f, aa: f32) -> f32 {
  let q = (p - o) / r;
  let g = length(q);
  if (g < 1e-6) { return 1.0; }
  let k = q / (r * g);
  let grad = length(vec2f(k.x * m.x + k.y * m.y, k.x * m.z + k.y * m.w));
  if (grad > 0.0) { return ramp((1.0 - g) / grad, aa); }
  return select(0.0, 1.0, g <= 1.0);
}

fn planeSample(pos: vec2f, pl: array<vec4f, 4>) -> vec3f {
  let m = pl[0];
  let u = m.x * pos.x + m.z * pos.y + pl[1].x;
  let v = m.y * pos.x + m.w * pos.y + pl[1].y;
  let uv0 = pl[1].zw;
  let span = pl[2].xy - uv0;
  let t = uv0 + vec2f(u, v) * span;
  let aa = pl[3].z;
  let du = length(m.xz);
  let dv = length(m.yw);
  let gu = abs(span.x) * du;
  let gv = abs(span.y) * dv;
  var fu = -1.0;
  var fv = -1.0;
  var su = -1.0;
  var sv = -1.0;
  if (du > 0.0) { fu = min(u, 1.0 - u) / du; }
  if (dv > 0.0) { fv = min(v, 1.0 - v) / dv; }
  if (gu > 0.0) { su = min(t.x, 1.0 - t.x) / gu; }
  if (gv > 0.0) { sv = min(t.y, 1.0 - t.y) / gv; }
  let kind = pl[2].z;
  let rad = vec2f(pl[2].w, pl[3].x);
  let src = ramp(su, aa) * ramp(sv, aa);
  var w = 0.0;
  if (kind > 0.5 && kind < 1.5) {
    w = min(ellipseCov(vec2f(u, v), vec2f(0.5), vec2f(0.5), m, aa), src);
  } else if (kind > 1.5 && kind < 2.5 && rad.x > 0.0 && rad.y > 0.0 &&
             (u < rad.x || u > 1.0 - rad.x) && (v < rad.y || v > 1.0 - rad.y)) {
    let o = vec2f(select(1.0 - rad.x, rad.x, u < rad.x), select(1.0 - rad.y, rad.y, v < rad.y));
    w = min(ellipseCov(vec2f(u, v), o, rad, m, aa), src);
  } else {
    w = ramp(min(fu, su), aa) * ramp(min(fv, sv), aa);
  }
  return vec3f(clamp(t, vec2f(0.0), vec2f(1.0)), w * pl[3].y);
}
`;

/**
 * WGSL declarations and `sample_<name>(pos, rect, scale)` of one source, from binding `b`; `scale` (a bitmap's
 * composite scale, `Stack.scale`) is read by bitmaps only.
 */
function sourceDecl(kind: SrcKind, name: string, b: number, plane: string, over: string): string {
  if (kind === 't')
    return `
@group(0) @binding(${b}) var ${name}: texture_2d<f32>;
fn sample_${name}(pos: vec2f, r: vec4f, sc: f32) -> vec4f {
  let q = uvIn(pos, r);
  return textureSampleLevel(${name}, samp, bitmapUv(pos, r, sc, ${name}), 0.0) * q.z;
}`;
  if (kind === 'e')
    return `
@group(0) @binding(${b}) var ${name}: texture_external;
fn sample_${name}(pos: vec2f, r: vec4f, sc: f32) -> vec4f {
  let q = uvIn(pos, r);
  let c = textureSampleBaseClampToEdge(${name}, samp, q.xy);
  return vec4f(c.rgb * c.a, c.a) * q.z;
}`;
  // Scene: c = base; if (video present) c = video over c; if (has over) c = over over c.
  return `
@group(0) @binding(${b}) var ${name}_base: texture_2d<f32>;
@group(0) @binding(${b + 1}) var ${name}_over: texture_2d<f32>;
@group(0) @binding(${b + 2}) var ${name}_video: texture_external;
fn sample_${name}(pos: vec2f, r: vec4f, sc: f32) -> vec4f {
  let q = uvIn(pos, r);
  let pl = u.${plane};
  let flags = u32(pl[3].w + 0.5);
  var c = textureSampleLevel(${name}_base, samp, frameUv(pos, ${name}_base), 0.0) * q.z;
  if ((flags & ${PLANE_VIDEO}u) != 0u) {
    let s = planeSample(pos, pl);
    let t = textureSampleBaseClampToEdge(${name}_video, samp, s.xy);
    let vc = vec4f(t.rgb * t.a, t.a) * s.z;
    c = vc + c * (1.0 - vc.a);
  }
  if ((flags & ${PLANE_HAS_OVER}u) != 0u) {
    let qo = uvIn(pos, u.${over});
    let o = textureSampleLevel(${name}_over, samp, frameUv(pos, ${name}_over), 0.0) * qo.z;
    c = o + c * (1.0 - o.a);
  }
  return c;
}`;
}

function singleShader(kind: SrcKind): string {
  return `${COMMON}${kind === 'v' ? PLANE : ''}
@group(0) @binding(1) var samp: sampler;
${sourceDecl(kind, 'srcA', 2, 'planeA', 'overA')}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return sample_srcA(pos.xy, u.rectA, u.p.z) * u.p.y;
}`;
}

function pairShader(a: SrcKind, b: SrcKind): string {
  return `${COMMON}${a === 'v' || b === 'v' ? PLANE : ''}
@group(0) @binding(1) var samp: sampler;
${FX_WGSL}
${sourceDecl(a, 'srcA', 2, 'planeA', 'overA')}
${sourceDecl(b, 'srcB', 2 + BINDINGS[KINDS.indexOf(a)]!, 'planeB', 'overB')}
${FX_PAIR_WGSL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  if (u.fx.x > 0.5) { return fxMix(u.fx, pos.xy, u.size.xy, u.rectA, u.rectB, u.p.zw) * u.p.y; }
  let ca = sample_srcA(pos.xy, u.rectA, u.p.z);
  let cb = sample_srcB(pos.xy, u.rectB, u.p.w);
  return mix(ca, cb, u.p.x) * u.p.y;
}`;
}

const SOLID_SHADER = `${COMMON}
@fragment fn fs() -> @location(0) vec4f { return u.color; }`;

/** The WGSL of every pipeline, in PIPELINES order (exported for tests); replace-t is single-t unblended. */
export function pipelineSources(): string[] {
  return [
    ...KINDS.map((k) => singleShader(k)),
    ...KINDS.flatMap((a) => KINDS.map((b) => pairShader(a, b))),
    SOLID_SHADER,
    singleShader('t'),
    PART_SHADER,
  ];
}

/** Mutable bind group descriptor whose source entries are swapped per draw (video and scenes). */
type DynDesc = { desc: GPUBindGroupDescriptor; entries: GPUBindGroupEntry[] };

export type GpuInit = {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
  layerCount: number;
  onLost: (reason: string) => void;
  onError?: (message: string) => void;
  /** Called once the canvas is bound to WebGPU (it can no longer give a 2D context). */
  onContext?: () => void;
  /** Upload budget per frame (bytes; default UPLOAD_BUDGET_BYTES) and CPU ms (UPLOAD_BUDGET_MS). */
  uploadBudgetBytes?: number;
  uploadBudgetMs?: number;
};

export async function createGpuCompositor(init: GpuInit): Promise<GpuCompositor> {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) throw new Error('WebGPU unavailable (navigator.gpu missing)');
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU unavailable (no adapter)');
  const device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', (ev) => {
    console.error('[ordo] WebGPU error:', (ev as GPUUncapturedErrorEvent).error.message);
    init.onError?.((ev as GPUUncapturedErrorEvent).error.message);
  });
  const context = init.canvas.getContext('webgpu');
  if (!context) throw new Error('WebGPU canvas context unavailable');
  init.onContext?.();
  const format = gpu.getPreferredCanvasFormat();
  context.configure({
    device,
    format,
    alphaMode: 'opaque',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  const c = new GpuCompositor(device, context, format, init.width, init.height, init.layerCount, {
    bytes: init.uploadBudgetBytes,
    ms: init.uploadBudgetMs,
  });
  // Keep the adapter reachable: if it is garbage collected some implementations drop the instance and
  // lose the device ("A valid external Instance reference no longer exists").
  c.adapter = adapter;
  await c.compile();
  let destroyed = false;
  c.onDestroy = () => {
    destroyed = true;
  };
  void device.lost.then((info) => {
    if (destroyed) return;
    init.onLost(info.message || String(info.reason));
  });
  return c;
}

/**
 * The 1x1 VideoFrame bound for a scene whose slot has no frame of its generation. It is never sampled:
 * the "video present" bit decides, since external textures may not keep alpha. It is opaque black, so a
 * wrong bit shows as black (which the compositor golden's poster probes catch) instead of hiding behind
 * an alpha that some GPUs keep.
 */
function placeholderFrame(): VideoFrame {
  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 1, 1);
  }
  return new VideoFrame(canvas, { timestamp: 0 });
}

export class GpuCompositor implements Compositor {
  readonly kind = 'webgpu' as const;
  onDestroy?: () => void;
  adapter?: GPUAdapter;
  /** Pipelines: single[k] and pair[ka * 3 + kb] by source kind (t e v), the test-pixel solid, replace-t. */
  private single: GPURenderPipeline[] = [];
  private pair: GPURenderPipeline[] = [];
  private solid!: GPURenderPipeline;
  private replace!: GPURenderPipeline;
  private sampler: GPUSampler;
  private uniformBuf: GPUBuffer;
  private uniformData = new Float32Array(SLOTS * UNIFORM_SLOT_FLOATS);
  private textures: GPUTexture[][] = [];
  private textureViews: GPUTextureView[][] = [];
  private bgSingle: GPUBindGroup[][] = [];
  private bgReplace: GPUBindGroup[][] = [];
  private bgPairTT: GPUBindGroup[][] = [];
  private bgSolidTest!: GPUBindGroup;
  /** Per layer, by kind index (e, v) and by pair index (all but tt): descriptors re-bound per draw. */
  private dynSingle: DynDesc[][] = [];
  private dynPair: DynDesc[][] = [];
  /** Per layer and stack index: the content version whose upload is complete (-1 none). */
  private uploaded: Int32Array[] = [];
  /**
   * Per layer and stack index, the strip upload in progress: its content version (-1 none), the part
   * (0 the bitmap or a scene's base, 1 a scene's over) and the next row of that part.
   */
  private stripVersion: Int32Array[] = [];
  private stripPart: Int32Array[] = [];
  private stripRow: Int32Array[] = [];
  // Scenes
  /** Per layer, the over textures of stacks 0 and 1 (null until a scene with an over is offered). */
  private overTex: (GPUTexture[] | null)[] = [];
  private overViews: (GPUTextureView[] | null)[] = [];
  /** Per layer, the in-place fade's texture (stack index 2), its view and the tt bind groups by live stack. */
  private fadeTex: (GPUTexture | null)[] = [];
  private fadeViews: (GPUTextureView | null)[] = [];
  private bgFadeTT: (GPUBindGroup[] | null)[] = [];
  /** Bytes of in-place fade textures allocated (GPU memory telemetry). */
  fadeBytes = 0;
  /** 1x1 transparent texture bound for a scene without an over (or without a base). */
  private clearTex!: GPUTexture;
  private clearView!: GPUTextureView;
  private placeholder: VideoFrame | null = null;
  /** Bytes of scene over textures allocated (GPU memory telemetry and tests). */
  overBytes = 0;
  // Video (external textures by slot; PLACEHOLDER is the placeholder frame)
  private ext: (GPUExternalTexture | null)[] = [];
  private extFrame = new Int32Array(MAX_VIDEO_SLOTS + 1).fill(-1);
  private importDesc: GPUExternalTextureDescriptor[] = [];
  private frameNo = 0;
  // Pass
  private colorAttachment: GPURenderPassColorAttachment;
  private passDesc: GPURenderPassDescriptor;
  private clearValue = { r: 0, g: 0, b: 0, a: 1 };
  private cmd: GPUCommandBuffer[] = [];
  private copyDst: GPUCopyExternalImageDestInfo;
  private copySrc: GPUCopyExternalImageSourceInfo;
  private srcOrigin = { x: 0, y: 0 };
  private dstOrigin = { x: 0, y: 0 };
  private copySize = new Uint32Array(2);
  /** The scissor of the draw being encoded: x0, y0, x1, y1 (device px). */
  private sc = new Float64Array(4);
  /** A scene plane's forward affine (scissor bounds of its video). */
  private fwd = new Float64Array(6);
  // Upload budget (design/27 §7.3)
  private readonly budgetBytes: number;
  private readonly budgetMs: number;
  private bytesLeft = 0;
  /** CPU ms and bytes of this frame's copies so far: the cost a due flip's next copy is predicted from. */
  private frameCopyMs = 0;
  private frameCopyBytes = 0;
  /** Between the first upload call of a frame and the drain after its submit. */
  private frameOpen = false;
  /** CPU time spent in uploads, per frame (telemetry `uploadMs`). */
  readonly uploads = new UploadMeter();
  /** Copies issued (tests and the venue bench). */
  copies = 0;
  /** The slide layer's moving parts (design/36), and the frame each stack's are drawn into over its own picture. */
  private readonly parts: GpuParts;
  private compTex: GPUTexture[] | null = null;
  private compViews: GPUTextureView[] = [];
  private compBase: GPUBindGroup[] = [];
  private compDyn: DynDesc[][] = [];
  private bgCompSingle: GPUBindGroup[] = [];
  private bgCompReplace: GPUBindGroup[] = [];
  /** By outgoing stack, then by which of the two is composed: 1 the outgoing, 2 the live. */
  private bgCompPair: GPUBindGroup[][] = [];
  private readonly composed = new Uint8Array(2);
  private readonly compMoves = new Uint8Array(2);
  private readonly compVersion = new Float64Array(2).fill(-1);
  private readonly compParts = new Float64Array(2).fill(-1);
  private readonly compPass: GPURenderPassDescriptor;
  private readonly compAttachment: GPURenderPassColorAttachment;
  private moving: FrameInputs['moving'];
  /** Layer draws encoded (the venue bench checks its compositions draw what they time). */
  layerDraws = 0;

  readonly device: GPUDevice;
  private context: GPUCanvasContext;
  private format: GPUTextureFormat;
  readonly width: number;
  readonly height: number;
  private layerCount: number;
  constructor(
    device: GPUDevice,
    context: GPUCanvasContext,
    format: GPUTextureFormat,
    width: number,
    height: number,
    layerCount: number,
    budget: { bytes?: number; ms?: number } = {},
  ) {
    this.device = device;
    this.context = context;
    this.format = format;
    this.width = width;
    this.height = height;
    this.layerCount = layerCount;
    this.budgetBytes =
      budget.bytes !== undefined && Number.isFinite(budget.bytes) && budget.bytes >= 0
        ? budget.bytes
        : UPLOAD_BUDGET_BYTES;
    this.budgetMs =
      budget.ms !== undefined && Number.isFinite(budget.ms) && budget.ms >= 0 ? budget.ms : UPLOAD_BUDGET_MS;
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.uniformBuf = device.createBuffer({
      size: SLOTS * UNIFORM_SLOT_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.colorAttachment = {
      view: undefined as unknown as GPUTextureView,
      clearValue: this.clearValue,
      loadOp: 'clear',
      storeOp: 'store',
    };
    this.passDesc = { colorAttachments: [this.colorAttachment] };
    this.compAttachment = {
      view: undefined as unknown as GPUTextureView,
      clearValue: { r: 0, g: 0, b: 0, a: 0 },
      loadOp: 'clear',
      storeOp: 'store',
    };
    this.compPass = { colorAttachments: [this.compAttachment] };
    this.parts = new GpuParts(device, this.sampler, width, height);
    this.copySrc = { source: undefined as unknown as ImageBitmap, origin: this.srcOrigin };
    this.copyDst = {
      texture: undefined as unknown as GPUTexture,
      origin: this.dstOrigin,
      premultipliedAlpha: true,
    };
    for (let s = 0; s <= MAX_VIDEO_SLOTS; s++) {
      this.ext.push(null);
      this.importDesc.push({ source: undefined as unknown as VideoFrame });
    }
  }

  /** Compile all pipelines and allocate every texture and bind group. */
  async compile(): Promise<void> {
    const d = this.device;
    const blend: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    const make = async (code: string, label: string) => {
      const module = d.createShaderModule({ code, label });
      const target: GPUColorTargetState =
        label === 'replace-t' ? { format: this.format } : { format: this.format, blend };
      return d.createRenderPipelineAsync({
        label,
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [target] },
        primitive: { topology: label === 'part' ? 'triangle-strip' : 'triangle-list' },
      });
    };
    const sources = pipelineSources();
    const pipes = await Promise.all(sources.map((code, i) => make(code, PIPELINES[i]!)));
    this.single = pipes.slice(0, 3);
    this.pair = pipes.slice(3, 12);
    this.solid = pipes[12]!;
    this.replace = pipes[13]!;
    this.parts.use(pipes[14]!);

    this.clearTex = d.createTexture({
      label: 'transparent-1x1',
      size: [1, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.clearView = this.clearTex.createView();
    this.placeholder = placeholderFrame();

    const ubuf = (slot: number): GPUBufferBinding => ({
      buffer: this.uniformBuf,
      offset: slot * UNIFORM_SLOT_BYTES,
      size: UNIFORM_SIZE,
    });
    const t = this.single[K_T]!;
    const tt = this.pair[K_T * 3 + K_T]!;
    for (let l = 0; l < this.layerCount; l++) {
      const texs: GPUTexture[] = [];
      for (let s = 0; s < 2; s++)
        texs.push(
          d.createTexture({
            label: `layer${l}-stack${s}`,
            size: [this.width, this.height],
            format: 'rgba8unorm',
            usage:
              GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
          }),
        );
      this.textures.push(texs);
      const views = texs.map((x) => x.createView());
      this.textureViews.push(views);
      const singleGroups = (pipe: GPURenderPipeline) =>
        [0, 1].map((s) =>
          d.createBindGroup({
            layout: pipe.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: ubuf(l) },
              { binding: 1, resource: this.sampler },
              { binding: 2, resource: views[s]! },
            ],
          }),
        );
      this.bgSingle.push(singleGroups(t));
      // An auto layout belongs to its pipeline: replace-t has bind groups of its own.
      this.bgReplace.push(singleGroups(this.replace));
      // Pair (A = outgoing stack, B = incoming stack), indexed by the outgoing stack.
      this.bgPairTT.push(
        [0, 1].map((out) =>
          d.createBindGroup({
            layout: tt.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: ubuf(l) },
              { binding: 1, resource: this.sampler },
              { binding: 2, resource: views[out]! },
              { binding: 3, resource: views[1 - out]! },
            ],
          }),
        ),
      );
      const dyn = (pipe: GPURenderPipeline, n: number): DynDesc => {
        const entries: GPUBindGroupEntry[] = [
          { binding: 0, resource: ubuf(l) },
          { binding: 1, resource: this.sampler },
        ];
        for (let i = 0; i < n; i++) entries.push({ binding: 2 + i, resource: views[0]! });
        return { entries, desc: { layout: pipe.getBindGroupLayout(0), entries } };
      };
      // Static bind groups serve t and tt; every other combination is re-bound per draw.
      const singles: DynDesc[] = [];
      for (let k = 0; k < 3; k++) if (k !== K_T) singles[k] = dyn(this.single[k]!, BINDINGS[k]!);
      const pairs: DynDesc[] = [];
      for (let a = 0; a < 3; a++)
        for (let b = 0; b < 3; b++)
          if (a !== K_T || b !== K_T)
            pairs[a * 3 + b] = dyn(this.pair[a * 3 + b]!, BINDINGS[a]! + BINDINGS[b]!);
      this.dynSingle.push(singles);
      this.dynPair.push(pairs);
      // Stack indices 0 and 1 (live and armed), and 2: an in-place fade's copy (`fadeTex`).
      this.uploaded.push(new Int32Array(3).fill(-1));
      this.stripVersion.push(new Int32Array(3).fill(-1));
      this.stripPart.push(new Int32Array(3));
      this.stripRow.push(new Int32Array(3));
      this.overTex.push(null);
      this.overViews.push(null);
      this.fadeTex.push(null);
      this.fadeViews.push(null);
      this.bgFadeTT.push(null);
    }
    this.bgSolidTest = d.createBindGroup({
      layout: this.solid.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: ubuf(TEST_SLOT) }],
    });
  }

  /**
   * The engine's offer hook: the first scene with an over allocates its layer's two over textures (+66 MB
   * at 4K), here rather than on the flip that shows it.
   */
  prepare(layer: number, c: StackContent<ImageBitmap>): void {
    if (layer < 0 || layer >= this.layerCount) return;
    if (c.kind === SRC_SCENE && c.over) this.allocOver(layer);
    // The first in-place fade of the layer (late parts): its fade texture, before the copy is uploaded.
    if (c.kind === SRC_BITMAP && c.refresh && (c.refreshFadeMs ?? 0) > 0) this.allocFade(layer);
  }

  private allocFade(l: number): void {
    if (this.fadeTex[l]) return;
    const tex = this.device.createTexture({
      label: `layer${l}-fade`,
      size: [this.width, this.height],
      format: 'rgba8unorm',
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const view = tex.createView();
    const views = this.textureViews[l]!;
    const tt = this.pair[K_T * 3 + K_T]!;
    // A = the live copy (stack `live`), B = the fresh copy fading in over it.
    this.bgFadeTT[l] = [0, 1].map((live) =>
      this.device.createBindGroup({
        layout: tt.getBindGroupLayout(0),
        entries: [
          {
            binding: 0,
            resource: { buffer: this.uniformBuf, offset: l * UNIFORM_SLOT_BYTES, size: UNIFORM_SIZE },
          },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: views[live]! },
          { binding: 3, resource: view },
        ],
      }),
    );
    this.fadeTex[l] = tex;
    this.fadeViews[l] = view;
    this.fadeBytes += this.width * this.height * 4;
  }

  private allocOver(l: number): void {
    if (this.overTex[l]) return;
    const texs: GPUTexture[] = [];
    for (let s = 0; s < 2; s++)
      texs.push(
        this.device.createTexture({
          label: `layer${l}-over${s}`,
          size: [this.width, this.height],
          format: 'rgba8unorm',
          // copyExternalImageToTexture needs RENDER_ATTACHMENT on its destination.
          usage:
            GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        }),
      );
    this.overTex[l] = texs;
    this.overViews[l] = texs.map((x) => x.createView());
    this.overBytes += 2 * this.width * this.height * 4;
  }

  /** See Compositor.gpuBytes: two layer textures per layer, plus the over and fade textures allocated. */
  gpuBytes(): number {
    return (
      this.textures.length * 2 * this.width * this.height * 4 +
      this.overBytes +
      this.fadeBytes +
      this.parts.bytes +
      this.compBytes()
    );
  }

  private compBytes(): number {
    return this.compTex ? 2 * this.width * this.height * 4 : 0;
  }

  /** See Compositor.prepareParts: the frames parts are drawn into, and every binding they take. */
  prepareParts(): void {
    const l = LAYER_INDEX.slide;
    if (this.compTex || l >= this.layerCount) return;
    const d = this.device;
    const slot = (i: number) => ({
      buffer: this.uniformBuf,
      offset: i * UNIFORM_SLOT_BYTES,
      size: UNIFORM_SIZE,
    });
    this.compTex = [0, 1].map((s) =>
      d.createTexture({
        label: `composed${s}`,
        size: [this.width, this.height],
        format: this.format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      }),
    );
    this.compViews = this.compTex.map((x) => x.createView());
    const group = (pipe: GPURenderPipeline, at: number, ...views: GPUTextureView[]) =>
      d.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: slot(at) },
          { binding: 1, resource: this.sampler },
          ...views.map((resource, i) => ({ binding: 2 + i, resource })),
        ],
      });
    const own = this.textureViews[l]!;
    const comp = this.compViews;
    const tt = this.pair[K_T * 3 + K_T]!;
    this.compBase = [0, 1].map((s) => group(this.single[K_T]!, COMPOSE_SLOT + s, own[s]!));
    this.bgCompSingle = [0, 1].map((s) => group(this.single[K_T]!, l, comp[s]!));
    this.bgCompReplace = [0, 1].map((s) => group(this.replace, l, comp[s]!));
    this.bgCompPair = [0, 1].map((out) =>
      [0, 1, 2, 3].map((m) => group(tt, l, (m & 1 ? comp : own)[out]!, (m & 2 ? comp : own)[1 - out]!)),
    );
    this.compDyn = [0, 1].map((s) =>
      [K_T, K_E, K_V].map((k) => {
        const entries: GPUBindGroupEntry[] = [
          { binding: 0, resource: slot(COMPOSE_SLOT + s) },
          { binding: 1, resource: this.sampler },
        ];
        for (let i = 0; i < BINDINGS[k]!; i++) entries.push({ binding: 2 + i, resource: own[0]! });
        return { entries, desc: { layout: this.single[k]!.getBindGroupLayout(0), entries } };
      }),
    );
  }

  dropParts(s: PartSet): void {
    this.parts.drop(s);
  }

  /**
   * Draw the slide layer's stacks that have moving parts into frames of their own: the slide's picture (and its
   * video), then the parts. Again only when something moved, a click came, or the content changed.
   */
  private compose(enc: GPUCommandEncoder, f: FrameInputs): void {
    /* @hot */
    this.composed[0] = 0;
    this.composed[1] = 0;
    const mv = f.moving;
    this.moving = mv;
    const l = LAYER_INDEX.slide;
    const ls = f.layers[l];
    if (!mv || !ls || mv.size === 0 || !this.compTex) return;
    for (let i = 0; i < 2; i++) {
      const s = ls.stacks[i]!;
      if (i !== ls.live && !ls.fading) continue;
      const set = s.key === '' ? null : mv.get(s.key);
      if (!set) continue;
      this.composed[i] = 1;
      const video = s.kind === SRC_SCENE && sceneVideoPresent(s, f.video);
      if (
        this.compMoves[i] === 0 &&
        !video &&
        this.compVersion[i] === s.version &&
        this.compParts[i] === mv.version
      )
        continue;
      this.compVersion[i] = s.version;
      this.compParts[i] = mv.version;
      this.compAttachment.view = this.compViews[i]!;
      const pass = enc.beginRenderPass(this.compPass);
      if (this.hasSource(s, f)) {
        const b = (COMPOSE_SLOT + i) * UNIFORM_SLOT_FLOATS;
        const u = this.uniformData;
        const k = this.kindOf(s, l, f);
        this.writeRect(s, f, b + U_RECT_A, b + U_OVER_A);
        if (k === K_V) this.writePlane(s, f, l, b + U_PLANE_A);
        u[b + U_P] = 1;
        u[b + U_P + 1] = 1;
        u[b + U_P + 2] = s.scale;
        u[b + U_P + 3] = 1;
        pass.setPipeline(this.single[k]!);
        if (k === K_T) pass.setBindGroup(0, this.compBase[i]!);
        else {
          const dd = this.compDyn[i]![k]!;
          this.bindSource(dd.entries, 2, k, s, i, l, f);
          pass.setBindGroup(0, this.device.createBindGroup(dd.desc));
        }
        pass.draw(3);
      }
      this.compMoves[i] = this.parts.draw(pass, set, mv.at(s.cueIndex), f.now) ? 1 : 0;
      pass.end();
    }
  }

  /** Whether stack `idx` of layer `l` is drawn from its composed frame. */
  private isComposed(l: number, idx: number): boolean {
    /* @hot */
    return l === LAYER_INDEX.slide && this.composed[idx] === 1;
  }

  /** The rect of a composed frame, or of a side a transition has nothing on: the frame, or nowhere. */
  private wholeRect(o: number, there: boolean): void {
    /* @hot */
    const u = this.uniformData;
    u[o] = there ? 0 : -10;
    u[o + 1] = there ? 0 : -10;
    u[o + 2] = there ? this.width : 1;
    u[o + 3] = there ? this.height : 1;
  }

  /** See Compositor.uploadMs. */
  uploadMs(): number {
    return this.uploads.max();
  }

  /** See Compositor.wholeUploads. */
  wholeUploads(): { count: number; maxMs: number } {
    return this.uploads.wholeUploads();
  }

  draw(f: FrameInputs): void {
    /* @hot */
    this.frameNo++;
    const d = this.device;
    this.clearValue.r = f.clear[0]!;
    this.clearValue.g = f.clear[1]!;
    this.clearValue.b = f.clear[2]!;
    this.colorAttachment.view = this.context.getCurrentTexture().createView();
    const enc = d.createCommandEncoder();
    this.compose(enc, f);
    const pass = enc.beginRenderPass(this.passDesc);
    const n = Math.min(f.layers.length, this.layerCount);
    // An opaque full-frame layer at full weight hides everything under it: start there.
    const first = opaqueFrom(f.layers, n, this.width, this.height);
    const opaque = n > 0 && opaqueLive(f.layers[first]!, this.width, this.height);
    for (let l = first; l < n; l++) this.drawLayer(pass, f.layers[l]!, l, f, opaque && l === first);
    if (f.testPixel[0]! >= 0) {
      const b = TEST_SLOT * UNIFORM_SLOT_FLOATS + U_COLOR;
      this.uniformData[b] = f.testPixel[0]! / 255;
      this.uniformData[b + 1] = f.testPixel[1]! / 255;
      this.uniformData[b + 2] = f.testPixel[2]! / 255;
      this.uniformData[b + 3] = 1;
      pass.setPipeline(this.solid);
      pass.setBindGroup(0, this.bgSolidTest);
      pass.setScissorRect(0, 0, 1, 1);
      pass.draw(3);
    }
    pass.end();
    d.queue.writeBuffer(this.uniformBuf, 0, this.uniformData);
    this.cmd[0] = enc.finish();
    d.queue.submit(this.cmd);
  }

  private drawLayer(
    pass: GPURenderPassEncoder,
    ls: LayerStack<ImageBitmap>,
    l: number,
    f: FrameInputs,
    /** The layer is the frame's opaque first layer (`opaqueFrom`): written without blending. */
    replace: boolean,
  ): void {
    /* @hot */
    const liveIdx = ls.live;
    const outIdx = 1 - liveIdx;
    const live = ls.stacks[liveIdx]!;
    const out = ls.stacks[outIdx]!;
    const liveComp = this.isComposed(l, liveIdx);
    const outComp = this.isComposed(l, outIdx);
    const fx = ls.fading ? ls.fadeFx : 0;
    const liveSrc = liveComp || this.hasSource(live, f);
    const outSrc = ls.fading && (outComp || this.hasSource(out, f));
    if (!liveSrc && !outSrc) return;
    // A transition that moves or masks needs both sides, one of them empty.
    const liveOn = liveSrc || fx !== 0;
    const outOn = outSrc || fx !== 0;
    const w = ls.weight(f.now);
    const u = this.uniformData;
    const base = l * UNIFORM_SLOT_FLOATS;
    const sc = this.sc;
    sc[0] = this.width;
    sc[1] = this.height;
    sc[2] = 0;
    sc[3] = 0;
    const fade = this.bgFadeTT[l];
    if (liveOn && !outOn && ls.refading && fade && this.hasSource(ls.incoming, f)) {
      // An in-place fade: the fresh copy (fade texture) over the live one, two bitmaps mixed in one pass.
      const inc = ls.incoming;
      this.writeRect(live, f, base + U_RECT_A, base + U_OVER_A);
      this.writeRect(inc, f, base + U_RECT_B, base + U_OVER_B);
      this.cover(live, K_T, f, l, base + U_RECT_A, base + U_OVER_A);
      this.cover(inc, K_T, f, l, base + U_RECT_B, base + U_OVER_B);
      if (!this.scissor(pass)) return;
      u[base + U_P] = ls.refadeWeight(f.now);
      u[base + U_P + 1] = 1;
      u[base + U_P + 2] = live.scale;
      u[base + U_P + 3] = inc.scale;
      u[base + U_FX] = 0;
      pass.setPipeline(this.pair[K_T * 3 + K_T]!);
      pass.setBindGroup(0, fade[liveIdx]!);
      pass.draw(3);
      this.layerDraws++;
      return;
    }
    if (liveOn && outOn) {
      const ka = outComp || !outSrc ? K_T : this.kindOf(out, l, f);
      const kb = liveComp || !liveSrc ? K_T : this.kindOf(live, l, f);
      if (outComp || !outSrc) this.wholeRect(base + U_RECT_A, outSrc);
      else this.writeRect(out, f, base + U_RECT_A, base + U_OVER_A);
      if (liveComp || !liveSrc) this.wholeRect(base + U_RECT_B, liveSrc);
      else this.writeRect(live, f, base + U_RECT_B, base + U_OVER_B);
      if (ka === K_V) this.writePlane(out, f, l, base + U_PLANE_A);
      if (kb === K_V) this.writePlane(live, f, l, base + U_PLANE_B);
      this.cover(out, ka, f, l, base + U_RECT_A, base + U_OVER_A);
      this.cover(live, kb, f, l, base + U_RECT_B, base + U_OVER_B);
      if (fx !== 0) this.grow(0, 0, this.width, this.height);
      if (!this.scissor(pass)) return;
      u[base + U_P] = w;
      u[base + U_P + 1] = 1;
      u[base + U_P + 2] = outComp ? 1 : out.scale;
      u[base + U_P + 3] = liveComp ? 1 : live.scale;
      u[base + U_FX] = fxKind(fx);
      u[base + U_FX + 1] = fxDir(fx);
      u[base + U_FX + 2] = fx === 0 ? 0 : fxProgress(fx, ls.progress(f.now));
      u[base + U_FX + 4] = this.width;
      u[base + U_FX + 5] = this.height;
      pass.setPipeline(this.pair[ka * 3 + kb]!);
      if (ka === K_T && kb === K_T)
        pass.setBindGroup(
          0,
          outComp || liveComp
            ? this.bgCompPair[outIdx]![(outComp ? 1 : 0) + (liveComp ? 2 : 0)]!
            : this.bgPairTT[l]![outIdx]!,
        );
      else {
        const dd = this.dynPair[l]![ka * 3 + kb]!;
        const next = this.bindSource(dd.entries, 2, ka, out, outIdx, l, f);
        this.bindSource(dd.entries, next, kb, live, liveIdx, l, f);
        pass.setBindGroup(0, this.device.createBindGroup(dd.desc));
      }
      pass.draw(3);
      this.layerDraws++;
      return;
    }
    const s = liveOn ? live : out;
    const sIdx = liveOn ? liveIdx : outIdx;
    const comp = liveOn ? liveComp : outComp;
    const k = comp ? K_T : this.kindOf(s, l, f);
    const alpha = liveOn ? w : 1 - w;
    if (comp) this.wholeRect(base + U_RECT_A, true);
    else this.writeRect(s, f, base + U_RECT_A, base + U_OVER_A);
    if (k === K_V) this.writePlane(s, f, l, base + U_PLANE_A);
    this.cover(s, k, f, l, base + U_RECT_A, base + U_OVER_A);
    if (!this.scissor(pass)) return;
    u[base + U_P] = 1;
    u[base + U_P + 1] = alpha;
    u[base + U_P + 2] = comp ? 1 : s.scale;
    u[base + U_P + 3] = 1;
    if (replace) {
      // Opaque and covering the frame: written without blending (nothing under it is drawn).
      pass.setPipeline(this.replace);
      pass.setBindGroup(0, comp ? this.bgCompReplace[sIdx]! : this.bgReplace[l]![sIdx]!);
    } else if (k === K_T) {
      pass.setPipeline(this.single[k]!);
      pass.setBindGroup(0, comp ? this.bgCompSingle[sIdx]! : this.bgSingle[l]![sIdx]!);
    } else {
      pass.setPipeline(this.single[k]!);
      const dd = this.dynSingle[l]![k]!;
      this.bindSource(dd.entries, 2, k, s, sIdx, l, f);
      pass.setBindGroup(0, this.device.createBindGroup(dd.desc));
    }
    pass.draw(3);
    this.layerDraws++;
  }

  /** Grow the scissor of this draw by what a source of kind `k` can cover (rects already written). */
  private cover(
    s: Stack<ImageBitmap>,
    k: number,
    f: FrameInputs,
    l: number,
    rect: number,
    over: number,
  ): void {
    /* @hot */
    const u = this.uniformData;
    this.grow(u[rect]!, u[rect + 1]!, u[rect + 2]!, u[rect + 3]!);
    if (k !== K_V) return;
    if (s.over && this.overViews[l]) this.grow(u[over]!, u[over + 1]!, u[over + 2]!, u[over + 3]!);
    if (!sceneVideoPresent(s, f.video)) return;
    // The video's frame (the plane's unit square) in device px, plus its anti-aliased edge.
    const m = this.fwd;
    if (!planeForward(s.plane, m)) {
      this.grow(0, 0, this.width, this.height); // degenerate: never cut what the shader decides
      return;
    }
    const ax = m[0]!;
    const ay = m[1]!;
    const bx = m[2]!;
    const by = m[3]!;
    const x0 = m[4]! + Math.min(ax, 0) + Math.min(bx, 0) - 2;
    const y0 = m[5]! + Math.min(ay, 0) + Math.min(by, 0) - 2;
    const x1 = m[4]! + Math.max(ax, 0) + Math.max(bx, 0) + 2;
    const y1 = m[5]! + Math.max(ay, 0) + Math.max(by, 0) + 2;
    this.grow(x0, y0, x1 - x0, y1 - y0);
  }

  private grow(x: number, y: number, w: number, h: number): void {
    /* @hot */
    if (!(w > 0 && h > 0)) return;
    const sc = this.sc;
    if (x < sc[0]!) sc[0] = x;
    if (y < sc[1]!) sc[1] = y;
    if (x + w > sc[2]!) sc[2] = x + w;
    if (y + h > sc[3]!) sc[3] = y + h;
  }

  /** Set the scissor to the covered rect in whole pixels within the frame; false when it is empty. */
  private scissor(pass: GPURenderPassEncoder): boolean {
    /* @hot */
    const sc = this.sc;
    const x0 = Math.max(0, Math.floor(sc[0]!));
    const y0 = Math.max(0, Math.floor(sc[1]!));
    const x1 = Math.min(this.width, Math.ceil(sc[2]!));
    const y1 = Math.min(this.height, Math.ceil(sc[3]!));
    if (!(x1 > x0 && y1 > y0)) return false;
    pass.setScissorRect(x0, y0, x1 - x0, y1 - y0);
    return true;
  }

  /**
   * Point the bind group entries of one source, from entry `at`, at its resources; returns the next.
   * `k` is the kind kindOf gave the source this frame, the kind its pipeline was chosen by: the entries
   * follow it, not the stack's content kind (a scene showing only its poster binds one texture, t).
   */
  private bindSource(
    e: GPUBindGroupEntry[],
    at: number,
    k: number,
    s: Stack<ImageBitmap>,
    idx: number,
    l: number,
    f: FrameInputs,
  ): number {
    /* @hot */
    if (k === K_E) {
      e[at]!.resource = this.extFor(s.videoSlot, f);
      return at + 1;
    }
    if (k === K_V) {
      e[at]!.resource = s.bitmap ? this.textureViews[l]![idx]! : this.clearView;
      const ov = this.overViews[l];
      e[at + 1]!.resource = s.over && ov ? ov[idx]! : this.clearView;
      e[at + 2]!.resource = sceneVideoPresent(s, f.video)
        ? this.extFor(s.videoSlot, f)
        : this.importExt(PLACEHOLDER, this.placeholder!);
      return at + 3;
    }
    // A bitmap, or a scene's base: both are uploaded into the stack's texture.
    e[at]!.resource = this.isComposed(l, idx) ? this.compViews[idx]! : this.textureViews[l]![idx]!;
    return at + 1;
  }

  /**
   * The rect of a source (uniform floats at `o`): a fitted video's, else its bitmap's sprite rect (a scene's
   * base); a scene also writes its over's at `ov`. A source without a bitmap has an empty rect.
   */
  private writeRect(s: Stack<ImageBitmap>, f: FrameInputs, o: number, ov: number): void {
    /* @hot */
    const u = this.uniformData;
    if (s.kind === SRC_VIDEO) {
      const fr = f.video.frames[s.videoSlot]!;
      fitRect(fr.displayWidth, fr.displayHeight, this.width, this.height, s.fit, u, o);
      return;
    }
    const b = s.bitmap;
    // A bitmap's drawn rect: its size times its composite scale (1 for a scene's base, `Stack.scale`).
    u[o] = s.x;
    u[o + 1] = s.y;
    u[o + 2] = b ? drawnPx(b.width, s.scale) : 0;
    u[o + 3] = b ? drawnPx(b.height, s.scale) : 0;
    if (s.kind !== SRC_SCENE) return;
    const v = s.over;
    u[ov] = s.overX;
    u[ov + 1] = s.overY;
    u[ov + 2] = v ? v.width : 0;
    u[ov + 3] = v ? v.height : 0;
  }

  /**
   * Copy a scene's plane into the uniform and set its flags for this frame: PLANE_VIDEO only while the
   * slot holds a frame of the stack's generation, PLANE_HAS_OVER only when an over texture is bound.
   */
  private writePlane(s: Stack<ImageBitmap>, f: FrameInputs, l: number, o: number): void {
    /* @hot */
    const u = this.uniformData;
    u.set(s.plane, o);
    let flags = 0;
    if (s.over && this.overViews[l]) flags |= PLANE_HAS_OVER;
    if (sceneVideoPresent(s, f.video)) flags |= PLANE_VIDEO;
    u[o + PLANE_FLAGS] = flags;
  }

  /** Import the slot's latest VideoFrame once per frame. */
  private extFor(slot: number, f: FrameInputs): GPUExternalTexture {
    /* @hot */
    return this.importExt(slot, f.video.frames[slot]!);
  }

  /** See Compositor.sampleFrame. Off the frame loop, on its own pipeline and a one-pixel target. */
  async sampleFrame(frame: VideoFrame): Promise<readonly number[] | null> {
    const d = this.device;
    d.pushErrorScope('validation');
    let read: GPUBuffer | undefined;
    let pixel: GPUTexture | undefined;
    try {
      const module = d.createShaderModule({ code: SAMPLE_FRAME, label: 'sample-frame' });
      const pipeline = d.createRenderPipeline({
        label: 'sample-frame',
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
      });
      pixel = d.createTexture({
        size: [1, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      read = d.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = d.createCommandEncoder();
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: pixel.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        d.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.sampler },
            { binding: 1, resource: d.importExternalTexture({ source: frame }) },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
      enc.copyTextureToBuffer({ texture: pixel }, { buffer: read, bytesPerRow: 256 }, [1, 1]);
      d.queue.submit([enc.finish()]);
    } catch {
      await d.popErrorScope();
      return null;
    }
    const error = await d.popErrorScope();
    try {
      if (error) return null;
      await read.mapAsync(GPUMapMode.READ);
      return [...new Uint8Array(read.getMappedRange(0, 4)).subarray(0, 3)];
    } catch {
      return null;
    } finally {
      read.destroy();
      pixel.destroy();
    }
  }

  private importExt(i: number, frame: VideoFrame): GPUExternalTexture {
    /* @hot */
    if (this.extFrame[i] !== this.frameNo || !this.ext[i]) {
      const desc = this.importDesc[i]!;
      desc.source = frame;
      this.ext[i] = this.device.importExternalTexture(desc);
      this.extFrame[i] = this.frameNo;
    }
    return this.ext[i]!;
  }

  /**
   * Source kind index of a stack this frame (t for bitmaps). A scene that shows only its base (no frame of
   * its generation, no over bound: the poster after onEnd 'black', Clear media, 'Hide while not playing'
   * or while the clip loads) draws as a bitmap: its base is the stack's texture, so the static t bind
   * groups serve it, with no placeholder import and no bind group per frame (design/27 §13).
   */
  private kindOf(s: Stack<ImageBitmap>, l: number, f: FrameInputs): number {
    /* @hot */
    if (s.kind === SRC_VIDEO) return K_E;
    if (s.kind !== SRC_SCENE) return K_T;
    if (s.bitmap === null || sceneVideoPresent(s, f.video)) return K_V;
    return s.over !== null && this.overViews[l] !== null ? K_V : K_T;
  }

  private hasSource(s: Stack<ImageBitmap>, f: FrameInputs): boolean {
    /* @hot */
    if (s.kind === SRC_EMPTY) return false;
    if (s.kind === SRC_BITMAP) return s.bitmap !== null;
    if (s.kind === SRC_SCENE) return s.bitmap !== null || s.over !== null || sceneVideoPresent(s, f.video);
    return s.videoSlot >= 0 && s.videoSlot < MAX_VIDEO_SLOTS && f.video.frames[s.videoSlot] != null;
  }

  /**
   * See Compositor.drainUploads: `draw` samples only textures uploaded here. `all` false (before a draw):
   * what the draw samples, in full, at once: content shown on the frame it changed (a `refresh` of the
   * live copy, content after a device loss). `all` true (after the submit): everything else, the armed
   * content of coming flips first, in strips within the frame's budget; a stack becomes ready when its
   * last strip is copied.
   */
  drainUploads(f: FrameInputs, all: boolean): void {
    /* @hot */
    const n = Math.min(f.layers.length, this.layerCount);
    this.moving = f.moving;
    this.openFrame();
    if (!all) {
      for (let l = 0; l < n; l++) {
        const ls = f.layers[l]!;
        const liveIdx = ls.live;
        this.ensureUploaded(l, liveIdx, ls.stacks[liveIdx]!, UP_WHOLE);
        if (ls.fading) this.ensureUploaded(l, 1 - liveIdx, ls.stacks[1 - liveIdx]!, UP_WHOLE);
        if (ls.refading) this.ensureUploaded(l, 2, ls.incoming, UP_WHOLE);
      }
      this.uploads.pause();
      return;
    }
    // What is on screen (when a caller skipped the pre-draw drain), then the content a pending flip waits
    // for, then the rest of the armed content.
    for (let l = 0; l < n; l++) {
      const ls = f.layers[l]!;
      this.ensureUploaded(l, ls.live, ls.stacks[ls.live]!, UP_WHOLE);
    }
    for (let l = 0; l < n; l++) {
      const ls = f.layers[l]!;
      const a = ls.stacks[1 - ls.live]!;
      if (ls.flipPending && a.key === ls.flipKey) this.ensureUploaded(l, 1 - ls.live, a, UP_STRIPS);
    }
    // Then the fresh copy of an in-place fade (it fades in once uploaded), then the rest.
    for (let l = 0; l < n; l++) {
      const ls = f.layers[l]!;
      if (ls.hasIncoming) this.ensureUploaded(l, 2, ls.incoming, UP_STRIPS);
    }
    // Track G (deepen C1; `armQueue`): queued content a pending flip targets (the next cue's stand-in, sent at its arm,
    // waiting behind a fade or the GO's own flip) goes into the layer's fade texture meanwhile, when the layer has one
    // (made by an earlier in-place fade: no texture is made for this) and no in-place fade uses it: its promotion is
    // then one GPU copy (`ensureUploaded`), so its flip is not held for strips on its due frame.
    for (let l = 0; l < n; l++) {
      const ls = f.layers[l]!;
      const q = ls.queued;
      if (
        ls.armQueue &&
        this.fadeTex[l] &&
        ls.hasQueued &&
        !ls.hasIncoming &&
        ls.flipPending &&
        ls.flipKey === q.key &&
        q.kind === SRC_BITMAP &&
        q.bitmap
      )
        this.ensureUploaded(l, 2, q, UP_STRIPS);
    }
    for (let l = 0; l < n; l++) {
      const ls = f.layers[l]!;
      this.ensureUploaded(l, 1 - ls.live, ls.stacks[1 - ls.live]!, UP_STRIPS);
    }
    this.uploads.end();
    this.frameOpen = false;
  }

  /** See Compositor.uploadDue. */
  uploadDue(f: FrameInputs, now: number, frameMs: number): boolean {
    /* @hot */
    const n = Math.min(f.layers.length, this.layerCount);
    this.moving = f.moving;
    this.openFrame();
    let readied = false;
    for (let l = 0; l < n; l++) {
      const ls = f.layers[l]!;
      if (!ls.flipPending || !flipDue(now, ls.flipAt, frameMs)) continue;
      const idx = 1 - ls.live;
      const a = ls.stacks[idx]!;
      if (a.key !== ls.flipKey || a.ready) continue;
      this.ensureUploaded(l, idx, a, UP_DUE);
      if (a.ready) readied = true;
    }
    this.uploads.pause();
    return readied;
  }

  /** The frame's first upload call opens its budget (bytes and CPU ms) and its upload time. */
  private openFrame(): void {
    /* @hot */
    if (this.frameOpen) {
      this.uploads.resume();
      return;
    }
    this.frameOpen = true;
    this.uploads.begin();
    this.bytesLeft = this.budgetBytes > 0 ? this.budgetBytes : Number.POSITIVE_INFINITY;
    this.frameCopyMs = 0;
    this.frameCopyBytes = 0;
  }

  /**
   * Upload a stack's bitmaps into its textures when its content changed (arm time, not every frame): all
   * at once (UP_WHOLE), the next strip within the frame's budget (UP_STRIPS), or what the frame's time
   * budget allows (UP_DUE, `dueRows`). Marks the stack ready once all of it is copied.
   */
  private ensureUploaded(l: number, idx: number, s: Stack<ImageBitmap>, mode: UploadMode): void {
    /* @hot */
    const up = this.uploaded[l]!;
    if (up[idx] === s.version) {
      s.ready = true;
      return;
    }
    if (s.kind !== SRC_BITMAP && s.kind !== SRC_SCENE) {
      up[idx] = s.version;
      s.ready = true;
      return;
    }
    // An in-place fade's copy that became this stack's (`LayerStack` keeps its version): copied on the GPU.
    const fade = this.fadeTex[l];
    // Track G (deepen C1): a queued copy promoted while part of it is in the fade texture: the rest goes there too.
    if (
      idx < 2 &&
      fade &&
      up[2] !== s.version &&
      this.stripVersion[l]![2] === s.version &&
      s.kind === SRC_BITMAP &&
      s.bitmap
    ) {
      this.ensureUploaded(l, 2, s, mode);
      if (up[2] !== s.version) {
        s.ready = false;
        return;
      }
    }
    if (idx < 2 && fade && up[2] === s.version && s.kind === SRC_BITMAP && s.bitmap) {
      if (l === LAYER_INDEX.slide && !this.partsUploaded(s.key, mode)) {
        s.ready = false;
        return;
      }
      this.copyFade(l, idx, s);
      up[idx] = s.version;
      s.ready = true;
      return;
    }
    if (idx === 2 && !fade) this.allocFade(l);
    const sv = this.stripVersion[l]!;
    const part = this.stripPart[l]!;
    const row = this.stripRow[l]!;
    if (sv[idx] !== s.version) {
      sv[idx] = s.version;
      part[idx] = 0;
      row[idx] = 0;
    }
    if (part[idx] === 0) {
      const tex = idx === 2 ? this.fadeTex[l]! : this.textures[l]![idx]!;
      if (s.bitmap && !this.uploadPart(tex, s.bitmap, s.x, s.y, row, idx, mode)) return;
      part[idx] = 1;
      row[idx] = 0;
    }
    if (part[idx] === 1 && s.kind === SRC_SCENE && s.over) {
      // prepare() allocated them when the scene was offered; this only runs for a compositor driven
      // without the engine's hook.
      if (!this.overTex[l]) this.allocOver(l);
      if (!this.uploadPart(this.overTex[l]![idx]!, s.over, s.overX, s.overY, row, idx, mode)) return;
    }
    if (idx < 2 && l === LAYER_INDEX.slide && !this.partsUploaded(s.key, mode)) {
      part[idx] = 2;
      return;
    }
    part[idx] = 3;
    up[idx] = s.version;
    sv[idx] = -1;
    s.ready = true;
  }

  private uploadMode: UploadMode = UP_WHOLE;
  private readonly copyPart = (tex: GPUTexture, b: ImageBitmap, rows: Int32Array, i: number): boolean =>
    this.uploadPart(tex, b, 0, 0, rows, i, this.uploadMode);

  /** The moving parts of the content with this key, copied within the frame's share like its picture. */
  private partsUploaded(key: string, mode: UploadMode): boolean {
    /* @hot */
    const set = this.moving?.get(key);
    if (!set) return true;
    if (!this.compTex) this.prepareParts();
    this.uploadMode = mode;
    return this.parts.upload(set, this.copyPart);
  }

  /** The rect of `s`'s bitmap from the layer's fade texture into its stack texture, on the GPU (one command). */
  private copyFade(l: number, idx: number, s: Stack<ImageBitmap>): void {
    const b = s.bitmap!;
    const w = Math.min(b.width, this.width - s.x);
    const h = Math.min(b.height, this.height - s.y);
    if (!(w > 0 && h > 0)) return;
    const enc = this.device.createCommandEncoder();
    enc.copyTextureToTexture(
      { texture: this.fadeTex[l]!, origin: { x: s.x, y: s.y } },
      { texture: this.textures[l]![idx]!, origin: { x: s.x, y: s.y } },
      [w, h],
    );
    this.device.queue.submit([enc.finish()]);
    this.copies++;
  }

  /**
   * Copy rows of `bitmap` into `texture` at its frame offset (dx, dy), from row `rows[idx]` on: all that is
   * left (UP_WHOLE), as many whole rows as the frame's budget allows (UP_STRIPS: at least one while it
   * lasts), or copies while the frame's time budget allows them (UP_DUE, `dueRows`). Returns true when the
   * part is complete. The bitmap is cut to the frame.
   */
  private uploadPart(
    texture: GPUTexture,
    bitmap: ImageBitmap,
    dx: number,
    dy: number,
    rows: Int32Array,
    idx: number,
    mode: UploadMode,
  ): boolean {
    /* @hot */
    const w = Math.min(bitmap.width, this.width - dx);
    const h = Math.min(bitmap.height, this.height - dy);
    if (!(w > 0 && h > 0)) return true;
    const rowBytes = w * 4;
    for (;;) {
      const from = rows[idx]!;
      let n = h - from;
      if (n <= 0) return true;
      if (mode === UP_STRIPS) {
        if (this.bytesLeft <= 0) return false;
        if (this.budgetMs > 0 && this.uploads.elapsed() >= this.budgetMs) return false;
        const fit = Math.floor(this.bytesLeft / rowBytes);
        if (fit < n) n = fit > 0 ? fit : 1;
      } else if (mode === UP_DUE) {
        const fit = this.dueRows(rowBytes);
        if (fit < 1) return false;
        if (fit < n) n = fit;
      }
      if (mode !== UP_WHOLE) this.bytesLeft -= n * rowBytes;
      this.copyRows(texture, bitmap, dx, dy, from, w, n, mode === UP_WHOLE);
      rows[idx] = from + n;
      if (mode !== UP_DUE || from + n >= h) return from + n >= h;
    }
  }

  /**
   * How many rows of `rowBytes` a flip due on this frame may copy now (design/27 §7.3): it spends the
   * frame's time budget, never held to its bytes. None once the frame's copies took UPLOAD_BUDGET_MS; while
   * none of this frame's copies is timed, one strip of the byte budget (which times one); then the rows
   * that this frame's copies so far (CPU ms per byte) say end within the time left, the rest in one go when
   * it does. A compositor made without a time budget holds due flips to the byte budget, as other strips.
   */
  private dueRows(rowBytes: number): number {
    /* @hot */
    if (!(this.budgetMs > 0)) {
      if (this.bytesLeft <= 0) return 0;
      const fit = Math.floor(this.bytesLeft / rowBytes);
      return fit > 0 ? fit : 1;
    }
    const left = this.budgetMs - this.uploads.elapsed();
    if (!(left > 0)) return 0;
    if (this.frameCopyBytes > 0) {
      const msPerRow = (this.frameCopyMs / this.frameCopyBytes) * rowBytes;
      return msPerRow > 0 ? Math.floor(left / msPerRow) : Number.MAX_SAFE_INTEGER;
    }
    if (!(this.budgetBytes > 0)) return Number.MAX_SAFE_INTEGER;
    const strip = Math.floor(this.budgetBytes / rowBytes);
    return strip > 0 ? strip : 1;
  }

  private copyRows(
    texture: GPUTexture,
    bitmap: ImageBitmap,
    dx: number,
    dy: number,
    row: number,
    w: number,
    n: number,
    /** Content on screen copied whole by design (UploadMeter: not a budgeted frame). */
    whole: boolean,
  ): void {
    /* @hot */
    this.copySrc.source = bitmap;
    this.srcOrigin.x = 0;
    this.srcOrigin.y = row;
    this.copyDst.texture = texture;
    this.dstOrigin.x = dx;
    this.dstOrigin.y = dy + row;
    this.copySize[0] = w;
    this.copySize[1] = n;
    this.copies++;
    this.uploads.work++;
    if (whole) this.uploads.whole++;
    const t0 = this.uploads.elapsed();
    try {
      this.device.queue.copyExternalImageToTexture(this.copySrc, this.copyDst, this.copySize);
    } catch (err) {
      console.error('[ordo] texture upload failed', err); // alloc-ok (error path)
    }
    this.frameCopyMs += this.uploads.elapsed() - t0;
    this.frameCopyBytes += w * n * 4;
  }

  destroy(): void {
    this.onDestroy?.();
    for (const l of this.textures) for (const t of l) t.destroy();
    for (const l of this.overTex) if (l) for (const t of l) t.destroy();
    for (const t of this.fadeTex) t?.destroy();
    this.parts.destroy();
    for (const t of this.compTex ?? []) t.destroy();
    this.clearTex?.destroy();
    this.placeholder?.close();
    this.placeholder = null;
    this.uniformBuf.destroy();
    try {
      this.context.unconfigure();
    } catch {
      /* already gone */
    }
    this.device.destroy();
  }
}
