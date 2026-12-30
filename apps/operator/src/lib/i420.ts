/**
 * A picture of `w` x `h` as a video holds it: brightness for each dot, colour for each four, in the range and the colours
 * (BT.709) that every TV takes for granted. A browser left to do it by itself may use the whole range, which an older TV
 * shows too dark. `rgba`: rows from below, as WebGL reads them; both sides even.
 */
export function toI420(rgba: Uint8Array, w: number, h: number, out: Uint8Array): void {
  let y = 0;
  let u = w * h;
  let v = u + (w * h) / 4;
  for (let row = 0; row < h; row += 2) {
    // Two rows at a time: the upper one, and the one under it.
    let a = (h - 1 - row) * w * 4;
    let b = a - w * 4;
    for (let x = 0; x < w; x += 2) {
      let [r, g, bl] = [0, 0, 0];
      for (let i = 0; i < 2; i++) {
        const [ar, ag, ab] = [rgba[a]!, rgba[a + 1]!, rgba[a + 2]!];
        const [br, bg, bb] = [rgba[b]!, rgba[b + 1]!, rgba[b + 2]!];
        out[y + i] = (1_081_344 + 11_966 * ar + 40_254 * ag + 4_064 * ab) >> 16;
        out[y + w + i] = (1_081_344 + 11_966 * br + 40_254 * bg + 4_064 * bb) >> 16;
        r += ar + br;
        g += ag + bg;
        bl += ab + bb;
        a += 4;
        b += 4;
      }
      out[u++] = (33_685_504 - 6_596 * r - 22_189 * g + 28_785 * bl) >> 18;
      out[v++] = (33_685_504 + 28_785 * r - 26_145 * g - 2_640 * bl) >> 18;
      y += 2;
    }
    y += w;
  }
}
