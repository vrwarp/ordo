import { PICTURE_MAX_WIDTH } from './picture-contract.ts';

/**
 * close-016 leak: pictures handed to the Canvas 2D compositor as GPU images.
 *
 * The asset worker draws on CPU canvases, so the bitmaps it sends are in memory. A Canvas 2D context the browser draws
 * on the GPU uploads such a bitmap at its first draw through its image cache, and Chromium keeps that upload (the
 * renderer's image cache entry and the GPU process's transfer-cache texture, 8.3 MB at 1920x1080) after the bitmap is
 * closed, until the cache's budget pushes it out: measured in arm N at 1080, 20-25 closed pictures held, 182 MB of
 * the GPU process. An image that is already on the GPU is drawn without that cache.
 *
 * `GpuUpload.copy` makes that GPU image once: the bitmap is uploaded into a WebGL2 texture (as the ImageBitmap holds
 * it), drawn 1:1 with `texelFetch` (no filtering, no blending) onto a WebGL2 canvas of the bitmap's size, and taken with
 * `transferToImageBitmap`: the same pixels, held by the GPU, freed when it is closed. The caller closes the memory
 * bitmap. Without WebGL2, or on any failure, `copy` returns null and the bitmap is used as it came (as 0.15.0).
 *
 * A copy is made only when the GPU has run all but COPIES_IN_FLIGHT - 1 of the earlier ones (`ready`: a fenceSync after
 * each copy, polled, never blocking). The upload goes through the WebGL context's transfer buffer: one issued while an earlier one still sits in
 * it waits on the thread until the GPU has taken that one, and under SwiftShader at 3840 with the GPU busy that wait was
 * 0.1-2.1 s per picture on the render worker (measured, close-016 leak), past its heartbeat limit. A picture arriving
 * while the uploader is not ready is held as it came and copied later (`Canvas2DCompositor.copyPending`).
 *
 * close-016 r14: the uploader's canvas is made once, at the size the window's full pictures arrive at (`uploadSize`),
 * and is never resized: a picture of any other size (a strip over a video, a sprite) is not copied (`fits` false) and is
 * held as it came, as 0.15.0. Measured (r14, pptx-media "clips and sounds"): resizing the WebGL canvas for a picture of
 * a new size waited on the GPU process, 1.1-2.1 s on the render worker each time while a video played on SwiftShader
 * (texImage2D, draw and transferToImageBitmap took 0-5 ms); past 3 s the render worker missed its heartbeat and was
 * restarted, and the restarted worker's own WebGL contexts waited the same way, so the Canvas 2D window never showed
 * the motion-background slide.
 *
 * GPU_UPLOAD_ON: shipped on. Off (`EngineOptions.gpuUpload` false, or the switch): no copy, as 0.15.0.
 */
export const GPU_UPLOAD_ON = true;

/**
 * close-016 r14: the size full pictures arrive at on a `width` x `height` window, the uploader's canvas size: the
 * window's own size up to PICTURE_MAX_WIDTH wide, beyond it PICTURE_MAX_WIDTH wide at the window's aspect (a B1 picture
 * or stand-in for a wider window is decoded at 1920 and scaled once on receipt, O28; the stand-in's rule in the asset
 * worker).
 */
export function uploadSize(width: number, height: number): [number, number] {
  const w = Math.min(width, PICTURE_MAX_WIDTH);
  return [w, Math.max(1, Math.round((height * w) / width))];
}

/**
 * Copies the GPU may still be running when another is made (a picture and its stand-in arrive together); more wait
 * (`ready` false) and are made later.
 */
export const COPIES_IN_FLIGHT = 2;

const VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
/**
 * Canvas pixel (x, y), counted from the top, is bitmap texel (x, y). The texture's row 0 is the bitmap's top row (WebGL
 * ignores UNPACK_FLIP_Y and UNPACK_PREMULTIPLY_ALPHA for an ImageBitmap: it is uploaded as it is held); the
 * framebuffer's row 0 is the bottom row of the image `transferToImageBitmap` takes, so the row is turned here
 * (measured: without it the copy was the bitmap upside down, byte for byte).
 */
const FS = `#version 300 es
precision highp float;
uniform sampler2D t;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  o = texelFetch(t, ivec2(p.x, textureSize(t, 0).y - 1 - p.y), 0);
}`;

export type GpuUpload = {
  /** Whether a copy can be made now without waiting: the GPU has run the previous one (never blocks). */
  ready(): boolean;
  /** close-016 r14: whether `b` is of the uploader's size (only such a picture is copied; any other is held as it came). */
  fits(b: ImageBitmap): boolean;
  /**
   * A GPU copy of `b` (same size and pixels), or null when none can be made (`b` not of the uploader's size, `fits`).
   * Never closes `b`; never resizes the uploader's canvas.
   */
  copy(b: ImageBitmap): ImageBitmap | null;
  /** Copies made so far. */
  readonly made: number;
  /**
   * close-016 leak check: whether the uploader's WebGL context is lost (a GPU process crash): every copy it made is gone
   * with it (the compositor puts the memory bitmaps back, `Canvas2DCompositor.restoreOriginals`). Never blocks.
   */
  lost(): boolean;
};

/**
 * An uploader on its own WebGL2 canvas of this thread, `width` x `height` for good (`uploadSize` of the window), or null
 * where WebGL2 on an OffscreenCanvas is not available.
 */
export function makeGpuUpload(width: number, height: number): GpuUpload | null {
  try {
    if (typeof OffscreenCanvas !== 'function' || !(width >= 1) || !(height >= 1)) return null;
    const canvas = new OffscreenCanvas(width, height);
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) return null;
    const shader = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type);
      if (!s) throw new Error('shader');
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const prog = gl.createProgram();
    if (!prog) return null;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    gl.bindVertexArray(gl.createVertexArray());
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(prog, 't'), 0);
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    let dead = false;
    let made = 0;
    const syncs: WebGLSync[] = [];
    return {
      get made() {
        return made;
      },
      lost() {
        /* @hot */
        return gl.isContextLost();
      },
      ready() {
        /* @hot */
        if (dead) return false;
        try {
          while (syncs.length > 0 && gl.getSyncParameter(syncs[0]!, gl.SYNC_STATUS) === gl.SIGNALED)
            gl.deleteSync(syncs.shift()!);
        } catch {
          dead = true;
          return false;
        }
        return syncs.length < COPIES_IN_FLIGHT;
      },
      fits(b) {
        /* @hot */
        return b.width === width && b.height === height;
      },
      // Once per arriving picture (render.worker.ts), not per frame.
      copy(b) {
        if (dead) return null;
        if (gl.isContextLost()) {
          dead = true;
          return null;
        }
        try {
          // close-016 r14: never resized (a resize waits on the GPU process): a picture of another size is not copied.
          if (b.width !== width || b.height !== height) return null;
          gl.viewport(0, 0, width, height);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          // The texture's storage is let go now: the copy is in the canvas.
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          const out = canvas.transferToImageBitmap();
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (sync) syncs.push(sync);
          gl.flush();
          made++;
          return out;
        } catch {
          dead = true;
          return null;
        }
      },
    };
  } catch {
    return null;
  }
}
