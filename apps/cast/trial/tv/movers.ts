/** Two more ways to move things than a 2D canvas: the browser's own layers, and WebGL. */

export type Move = { name: string; draw(t: number): void };
export type Movers = { list: Move[]; close(): void };

const place = (i: number, t: number) => {
  const a = t / 900 + i;
  return {
    x: 0.4 + 0.4 * Math.sin(a),
    y: 0.45 + 0.4 * Math.cos(a * 1.3),
    alpha: 0.6 + 0.4 * Math.sin(a * 2),
  };
};
/** There and back, a second each: 0 to 1 to 0. */
const swing = (t: number) => Math.abs(((t / 1000) % 2) - 1);

function copy(b: CanvasImageSource & { width: number; height: number }): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = b.width;
  c.height = b.height;
  c.getContext('2d')!.drawImage(b, 0, 0);
  return c;
}

/** Each piece an element of its own that the browser moves without drawing it again. */
export function byLayers(piece: HTMLCanvasElement, slides: readonly ImageBitmap[]): Movers {
  const at = document.createElement('div');
  at.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;overflow:hidden';
  document.body.insertBefore(at, document.getElementById('text'));
  const add = (c: HTMLCanvasElement, w: string) => {
    c.style.cssText = `position:absolute;top:0;left:0;width:${w};will-change:transform,opacity`;
    at.appendChild(c);
    return c;
  };
  let shown = '';
  let els: HTMLCanvasElement[] = [];
  const show = (what: string, make: () => HTMLCanvasElement[]) => {
    if (shown === what) return;
    shown = what;
    at.textContent = '';
    els = make();
  };
  const two = () => slides.map((s) => add(copy(s), '100%'));
  return {
    list: [
      ...[5, 20, 50].map((n) => ({
        name: `${n} pieces`,
        draw(t: number) {
          show(`p${n}`, () => Array.from({ length: n }, () => add(copy(piece), '20%')));
          els.forEach((e, i) => {
            const p = place(i, t);
            e.style.transform = `translate3d(${p.x * innerWidth}px,${p.y * innerHeight}px,0)`;
            e.style.opacity = String(p.alpha);
          });
        },
      })),
      {
        name: 'crossfade',
        draw(t) {
          show('two', two);
          els[0]!.style.transform = els[1]!.style.transform = '';
          els[0]!.style.opacity = '1';
          els[1]!.style.opacity = String(swing(t));
        },
      },
      {
        name: 'push',
        draw(t) {
          show('two', two);
          const p = swing(t);
          els[0]!.style.opacity = els[1]!.style.opacity = '1';
          els[0]!.style.transform = `translate3d(${-p * innerWidth}px,0,0)`;
          els[1]!.style.transform = `translate3d(${(1 - p) * innerWidth}px,0,0)`;
        },
      },
    ],
    close: () => at.remove(),
  };
}

const VERTEX = `attribute vec2 p; uniform vec4 box; varying vec2 uv;
void main() { uv = p; vec2 q = box.xy + p * box.zw; gl_Position = vec4(q.x * 2.0 - 1.0, 1.0 - q.y * 2.0, 0.0, 1.0); }`;
const FRAGMENT = `precision mediump float; varying vec2 uv; uniform sampler2D pic; uniform float alpha; uniform float edge;
void main() { gl_FragColor = texture2D(pic, uv) * alpha * step(uv.x, edge); }`;

/** Everything a textured rectangle, drawn by the graphics chip. */
export function byWebGL(w: number, piece: HTMLCanvasElement, slides: readonly ImageBitmap[]): Movers {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = Math.round((w * 9) / 16);
  canvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%';
  document.body.insertBefore(canvas, document.getElementById('text'));
  const gl = canvas.getContext('webgl', { antialias: false, depth: false, premultipliedAlpha: true })!;
  if (!gl) throw new Error('no WebGL');
  const program = gl.createProgram()!;
  for (const [type, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, text);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0);
  const at = (n: string) => gl.getUniformLocation(program, n);
  const [box, alpha, edge] = [at('box'), at('alpha'), at('edge')];
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const texture = (b: TexImageSource) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ] as const)
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const small = texture(piece);
  const [a, b] = slides.map((s) => texture(copy(s))) as [WebGLTexture, WebGLTexture];
  const rect = (t: WebGLTexture, x: number, y: number, rw: number, rh: number, o = 1, e = 1) => {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform4f(box, x, y, rw, rh);
    gl.uniform1f(alpha, o);
    gl.uniform1f(edge, e);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const frame = (fn: (t: number) => void) => (t: number) => {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    fn(t);
  };
  return {
    list: [
      ...[5, 20, 50].map((n) => ({
        name: `${n} pieces`,
        draw: frame((t) => {
          for (let i = 0; i < n; i++) {
            const p = place(i, t);
            rect(small, p.x, p.y, 0.2, 1 / 9, p.alpha);
          }
        }),
      })),
      {
        name: 'crossfade',
        draw: frame((t) => {
          rect(a, 0, 0, 1, 1);
          rect(b, 0, 0, 1, 1, swing(t));
        }),
      },
      {
        name: 'push',
        draw: frame((t) => {
          const p = swing(t);
          rect(a, -p, 0, 1, 1);
          rect(b, 1 - p, 0, 1, 1);
        }),
      },
      {
        name: 'wipe',
        draw: frame((t) => {
          rect(a, 0, 0, 1, 1);
          rect(b, 0, 0, 1, 1, 1, swing(t));
        }),
      },
    ],
    close() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    },
  };
}
