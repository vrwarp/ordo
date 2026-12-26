import {
  type BuildAt,
  PS_ALPHA,
  PS_DX,
  PS_DY,
  PS_MASK,
  PS_MDIR,
  PS_MH,
  PS_MP,
  PS_MW,
  PS_MX,
  PS_MY,
  PS_PX,
  PS_PY,
  PS_SCALE,
  PS_SIZE,
  PS_TURN,
  type PartSet,
  partState,
} from './parts.ts';
import { FX_WGSL } from './transition-fx.ts';

/**
 * The moving parts of a slide on WebGPU (design/36): each part is a texture and one quad, placed and masked by
 * `partState`. The compositor (gpu.ts) draws them over the slide's own picture into a frame-sized texture, which
 * then takes the slide's place in the layer, so every transition works with it as it is.
 */

export const PART_SHADER = /* wgsl */ `
struct P {
  turn: vec4f,
  rect: vec4f,
  pivot: vec4f,
  mask: vec4f,
  box: vec4f,
  frame: vec4f,
};
@group(0) @binding(0) var<uniform> u: P;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var tex: texture_2d<f32>;
${FX_WGSL}
struct V { @builtin(position) pos: vec4f, @location(0) at: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  // One pixel past the picture on each side, for a smooth edge when it is turned.
  let c = vec2f(f32(i & 1u), f32(i >> 1u));
  let q = u.rect.xy - vec2f(1.0) + c * (u.rect.zw + vec2f(2.0));
  let d = q - u.pivot.xy;
  let r = u.pivot.xy + u.pivot.zw + vec2f(u.turn.x * d.x - u.turn.y * d.y, u.turn.y * d.x + u.turn.x * d.y);
  var o: V;
  o.pos = vec4f(r.x / u.frame.x * 2.0 - 1.0, 1.0 - r.y / u.frame.y * 2.0, 0.0, 1.0);
  o.at = q;
  return o;
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  let p = v.at - u.rect.xy;
  let e = clamp(min(p, u.rect.zw - p) + vec2f(0.5), vec2f(0.0), vec2f(1.0));
  let c = textureSampleLevel(tex, samp, clamp(p / u.rect.zw, vec2f(0.0), vec2f(1.0)), 0.0);
  var m = e.x * e.y * u.turn.z;
  if (u.mask.x != 0.0) {
    let uv = (v.at + u.pivot.zw - u.box.xy) / u.box.zw;
    if (u.mask.x < 0.0) { m = m * select(0.0, 1.0, all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0))); }
    else { m = m * fxMask(u.mask, clamp(uv, vec2f(0.0), vec2f(1.0)), u.box.zw); }
  }
  return c * m;
}`;

/** Uniform bytes a part: six vec4, on the 256-byte step a buffer offset needs. */
const STRIDE = 256;
const STRIDE_F = STRIDE / 4;

type Held = {
  textures: (GPUTexture | null)[];
  groups: GPUBindGroup[];
  buffer: GPUBuffer;
  data: Float32Array<ArrayBuffer>;
  rows: Int32Array;
  /** Parts uploaded whole, from the first. */
  done: number;
  bytes: number;
};

export class GpuParts {
  private readonly held = new Map<PartSet, Held>();
  private readonly state = new Float64Array(PS_SIZE);
  private pipeline: GPURenderPipeline | null = null;
  bytes = 0;
  private readonly device: GPUDevice;
  private readonly sampler: GPUSampler;
  private readonly width: number;
  private readonly height: number;

  constructor(device: GPUDevice, sampler: GPUSampler, width: number, height: number) {
    this.device = device;
    this.sampler = sampler;
    this.width = width;
    this.height = height;
  }

  use(pipeline: GPURenderPipeline): void {
    this.pipeline = pipeline;
  }

  private hold(set: PartSet): Held {
    const n = set.parts.length;
    const h: Held = {
      textures: Array.from({ length: n }, () => null),
      groups: [],
      buffer: this.device.createBuffer({
        label: 'parts',
        size: Math.max(1, n) * STRIDE,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      }),
      data: new Float32Array(Math.max(1, n) * STRIDE_F),
      rows: new Int32Array(n),
      done: 0,
      bytes: 0,
    };
    this.held.set(set, h);
    return h;
  }

  /** Copy what is left of the parts with `copy` (rows of one picture; false: the frame's share is spent). */
  upload(
    set: PartSet,
    copy: (texture: GPUTexture, bitmap: ImageBitmap, rows: Int32Array, i: number) => boolean,
  ): boolean {
    const h = this.held.get(set) ?? this.hold(set);
    for (; h.done < set.parts.length; h.done++) {
      const i = h.done;
      const b = set.parts[i]!.bitmap;
      let tex = h.textures[i];
      if (!tex) {
        tex = this.device.createTexture({
          label: 'part',
          size: [Math.max(1, b.width), Math.max(1, b.height)],
          format: 'rgba8unorm',
          usage:
            GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        });
        h.textures[i] = tex;
        h.bytes += b.width * b.height * 4;
        this.bytes += b.width * b.height * 4;
        h.groups[i] = this.device.createBindGroup({
          layout: this.pipeline!.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: h.buffer, offset: i * STRIDE, size: 96 } },
            { binding: 1, resource: this.sampler },
            { binding: 2, resource: tex.createView() },
          ],
        });
      }
      if (!copy(tex, b, h.rows, i)) return false;
    }
    return true;
  }

  /** Draw the parts at `now` into the pass; whether any still moves. */
  draw(pass: GPURenderPassEncoder, set: PartSet, at: BuildAt, now: number): boolean {
    /* @hot */
    const h = this.held.get(set);
    if (!h || !this.pipeline) return false;
    const s = this.state;
    const d = h.data;
    let moving = false;
    pass.setPipeline(this.pipeline);
    for (let i = 0; i < h.done; i++) {
      const p = set.parts[i]!;
      if (partState(p, at, now, this.width, this.height, s)) moving = true;
      if (!(s[PS_ALPHA]! > 0) || !(s[PS_SCALE]! > 0.001)) continue;
      const o = i * STRIDE_F;
      d[o] = Math.cos(s[PS_TURN]!) * s[PS_SCALE]!;
      d[o + 1] = Math.sin(s[PS_TURN]!) * s[PS_SCALE]!;
      d[o + 2] = s[PS_ALPHA]!;
      d[o + 4] = p.x;
      d[o + 5] = p.y;
      d[o + 6] = p.w;
      d[o + 7] = p.h;
      d[o + 8] = s[PS_PX]!;
      d[o + 9] = s[PS_PY]!;
      d[o + 10] = s[PS_DX]!;
      d[o + 11] = s[PS_DY]!;
      d[o + 12] = s[PS_MASK]!;
      d[o + 13] = s[PS_MDIR]!;
      d[o + 14] = s[PS_MP]!;
      d[o + 16] = s[PS_MX]!;
      d[o + 17] = s[PS_MY]!;
      d[o + 18] = Math.max(1, s[PS_MW]!);
      d[o + 19] = Math.max(1, s[PS_MH]!);
      d[o + 20] = this.width;
      d[o + 21] = this.height;
      pass.setBindGroup(0, h.groups[i]!);
      pass.draw(4);
    }
    this.device.queue.writeBuffer(h.buffer, 0, d);
    return moving;
  }

  drop(set: PartSet): void {
    const h = this.held.get(set);
    if (!h) return;
    this.held.delete(set);
    for (const t of h.textures) t?.destroy();
    h.buffer.destroy();
    this.bytes -= h.bytes;
  }

  destroy(): void {
    for (const s of [...this.held.keys()]) this.drop(s);
  }
}
