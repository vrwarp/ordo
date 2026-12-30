import {
  createMotionEngine,
  MOTION_LOOP,
  MOTION_SCENES,
  MOTION_START,
  motionScene,
  presetSpec,
} from './index.ts';

/** The page of `loop.browser.test.ts`: the generated backgrounds as videos that go round. */

const [W, H] = [192, 108];
const STEP = 1000 / MOTION_LOOP.fps;

function setup(loop?: number) {
  const canvas = document.createElement('canvas');
  const engine = createMotionEngine(canvas, { width: W, height: H, divide: 1, loop, software: true });
  if (!engine) throw new Error('no WebGL 2');
  const gl = canvas.getContext('webgl2')!;
  const at = (scene: NonNullable<ReturnType<typeof motionScene>>, ms: number) => {
    if (engine.prepare(scene, true) !== 'ready' || !engine.draw(scene, MOTION_START + ms))
      throw new Error('not drawn');
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  return { at, engine };
}
const between = (a: Uint8Array, b: Uint8Array) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / (W * H * 3);
};

export type LoopCheck = {
  name: string;
  /** The first picture beside the still every screen starts from. */
  still: number;
  /** The step over the seam, and an ordinary one. Four pictures long, so that the grain has changed in each. */
  seam: number;
  step: number;
  /** Half the loop later. */
  moved: number;
};

/** Every `of`th, from `from` on: pages side by side share the work. */
export function checkLoops(from: number, of: number): LoopCheck[] {
  const { ms } = MOTION_LOOP;
  const loop = setup(ms);
  const plain = setup();
  const wall = MOTION_SCENES.find((s) => s.name === 'Watchmen')!;
  const arches = MOTION_SCENES.find((s) => s.name === 'Many Rooms')!;
  const specs = [
    ...MOTION_SCENES.map(presetSpec),
    // A view that pans on and on: along hills, which do not come round in that time, and along arches, which do.
    { ...presetSpec(wall), preset: 'hills to the left', pan: 'left' as const },
    { ...presetSpec(arches), preset: 'arches to the right', pan: 'right' as const },
  ];
  const mine = specs.filter((_, i) => i % of === from);
  const out = mine.map((spec) => {
    const scene = motionScene(spec)!;
    const first = loop.at(scene, 0);
    return {
      name: spec.preset!,
      still: between(first, plain.at(scene, 0)),
      seam: between(loop.at(scene, ms - 2 * STEP), loop.at(scene, ms + 2 * STEP)),
      step: between(loop.at(scene, 2 * STEP), loop.at(scene, 6 * STEP)),
      moved: between(first, loop.at(scene, ms / 2)),
    };
  });
  loop.engine.dispose();
  plain.engine.dispose();
  return out;
}

Object.assign(window, { __checkLoops: checkLoops });
