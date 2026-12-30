/**
 * A decoded photo, taken out of the browser's own keeping (design/46 §7). Where the graphics chip draws, Chrome 90 keeps
 * a copy of every decoded picture that was drawn in graphics memory, after `close` too: with forty photos 260 MB in a
 * desktop Chrome, which a Chromecast has not. What WebGL draws is not kept, so a photo goes through it once and is from
 * then on like a slide drawn here: closed is gone. It leaves over a plain canvas: a picture taken from the WebGL canvas
 * itself keeps that canvas's own buffers alive, as large as the photo, four of them beside three photos.
 */
type Through = (photo: ImageBitmap) => ImageBitmap;

const POINTS =
  'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x,1.-a.y);gl_Position=vec4(a*2.-1.,0,1);}';
const COLOURS =
  'precision highp float;varying vec2 v;uniform sampler2D t;void main(){gl_FragColor=texture2D(t,v);}';

function copied(c: OffscreenCanvas): ImageBitmap {
  const to = new OffscreenCanvas(c.width, c.height);
  const g = to.getContext('2d');
  if (!g) throw new Error('no canvas for a photo');
  g.drawImage(c, 0, 0);
  const b = to.transferToImageBitmap();
  // Let go at once, not when the browser gets to it.
  to.width = 0;
  return b;
}

function make(): Through | undefined {
  const c = new OffscreenCanvas(1, 1);
  const gl = c.getContext('webgl', { antialias: false, depth: false, stencil: false });
  // Coarser numbers than these would miss pixels of a wide photo.
  if (!gl || (gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision ?? 0) < 16)
    return undefined;
  const program = gl.createProgram()!;
  for (const [type, text] of [
    [gl.VERTEX_SHADER, POINTS],
    [gl.FRAGMENT_SHADER, COLOURS],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(program, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const most = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

  return (photo) => {
    const { width: w, height: h } = photo;
    if (gl.isContextLost() || Math.max(w, h) > most) return photo;
    c.width = w;
    c.height = h;
    gl.viewport(0, 0, w, h);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [name, value] of [
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
      [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
    ] as const)
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, photo);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.deleteTexture(texture);
    // A chip that could not: the photo as it is.
    const out = gl.getError() === gl.NO_ERROR && !gl.isContextLost() ? copied(c) : undefined;
    c.width = c.height = 1;
    if (!out) return photo;
    // What was deleted goes when the commands do.
    gl.flush();
    photo.close();
    return out;
  };
}

let through: Through | undefined;
let asked = false;
/** The same photo, whose memory is given back when it is closed; `photo` itself where there is no WebGL. */
export function closable(photo: ImageBitmap): ImageBitmap {
  if (!asked) {
    asked = true;
    try {
      through = make();
    } catch {
      // As it is, then.
    }
  }
  return through ? through(photo) : photo;
}
