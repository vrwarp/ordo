import {
  createMotionEngine,
  MOTION_SCENES,
  MOTION_START,
  type MotionEngine,
  type MotionScene,
  motionScene,
  presetSpec,
} from './index.ts';
import { setup } from './scenes.page.test-util.ts';

/** The page of `step.browser.test.ts`: coming to a picture in small steps, beside `prepare`, which does it at once. */

const SMALL = { width: 160, height: 90, divide: 2, software: true };

/** Ten scenes from all over the list. */
const SCENES = MOTION_SCENES.filter((_, i) => i % 7 === 3)
  .slice(0, 10)
  .map((p) => ({ name: p.name, scene: motionScene(presetSpec(p))! }));

/** Takes steps until the scene can be drawn, as the finder's worker does. How many there were, or what is wrong. */
async function walk(engine: MotionEngine, scene: MotionScene): Promise<number | 'failed'> {
  for (let n = 1; ; n++) {
    const state = engine.step(scene);
    if (state !== 'compiling') return state === 'ready' ? n : state;
    do await new Promise((done) => setTimeout(done, 1));
    while (engine.busy());
  }
}

const off = (a: Uint8Array, b: Uint8Array) =>
  a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i]!)), 0);

export type StepCheck = {
  name: string;
  steps: number | 'failed';
  /** The programs the engine holds after it. */
  held: number;
  /** What WebGL has to complain of; 0 is nothing. */
  error: number;
  /** The largest channel difference from the picture after `prepare`. */
  off: number;
  /** The same of the scene before, drawn again when this one is ready but was not drawn yet. */
  before: number;
};

export async function checkSteps(): Promise<StepCheck[]> {
  const bySteps = setup();
  const atOnce = setup();
  const out: StepCheck[] = [];
  let before: { scene: MotionScene; px: Uint8Array } | undefined;
  for (const { name, scene } of SCENES) {
    const steps = await walk(bySteps.engine, scene);
    const error = bySteps.canvas.getContext('webgl2')!.getError();
    const row: StepCheck = { name, steps, held: bySteps.engine.held(), error, off: 0, before: 0 };
    out.push(row);
    if (before) {
      bySteps.engine.draw(before.scene, MOTION_START);
      row.before = off(before.px, bySteps.read());
    }
    bySteps.engine.draw(scene, MOTION_START);
    const px = bySteps.read();
    atOnce.engine.prepare(scene, true);
    atOnce.engine.draw(scene, MOTION_START);
    row.off = off(px, atOnce.read());
    before = { scene, px };
  }
  bySteps.engine.dispose();
  atOnce.engine.dispose();
  return out;
}

/**
 * Two scenes made ready in turns with a driver that finishes a program only when told to, always the one it has had
 * longest: the most programs it had at a time.
 */
export function mostAtDriver(inFlight: number): number {
  const canvas = document.createElement('canvas');
  // The engine is given this same context.
  const gl = canvas.getContext('webgl2')!;
  const DONE = 0x91b1;
  const at: WebGLProgram[] = [];
  let most = 0;
  const { linkProgram, getProgramParameter, getExtension } = gl;
  gl.linkProgram = (p) => {
    most = Math.max(most, at.push(p));
    linkProgram.call(gl, p);
  };
  gl.getProgramParameter = (p, what) =>
    what === DONE ? !at.includes(p) : getProgramParameter.call(gl, p, what);
  gl.getExtension = (name: string) =>
    name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: DONE } : getExtension.call(gl, name);
  const engine = createMotionEngine(canvas, SMALL)!;
  const left = SCENES.slice(0, 2).map((s) => s.scene);
  while (left.length) {
    // More than once, so that one which starts programs at every step is found out.
    for (let k = 0; k < 6; k++)
      if (left[k % 2] && engine.step(left[k % 2]!, inFlight) === 'ready') left.splice(k % 2, 1);
    at.shift();
  }
  engine.dispose();
  return most;
}

/** The most programs held while ten scenes are made ready one after another, and whether the first can come back. */
export async function mostHeld(keep: number): Promise<{ held: number; back: number | 'failed' }> {
  const engine = createMotionEngine(document.createElement('canvas'), { ...SMALL, keep })!;
  let held = 0;
  for (const { scene } of SCENES) {
    await walk(engine, scene);
    held = Math.max(held, engine.held());
  }
  const back = await walk(engine, SCENES[0]!.scene);
  engine.dispose();
  return { held, back };
}

/** A scene whose light the driver refuses, and then the same without it. */
export async function refusal(): Promise<{ states: (number | 'failed')[]; errors: string[] }> {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2')!;
  const errors: string[] = [];
  const engine = createMotionEngine(canvas, { ...SMALL, onError: (m) => errors.push(m) })!;
  const { shaderSource } = gl;
  let nr = 0;
  // One at a time in the order they are drawn: the ground is the first, the light the second.
  gl.shaderSource = (shader, source) => shaderSource.call(gl, shader, ++nr === 2 ? 'no shader' : source);
  const { scene } = SCENES.find((s) => s.scene.light && !s.scene.onHill)!;
  const states = [
    await walk(engine, scene),
    await walk(engine, scene),
    await walk(engine, { ...scene, light: undefined }),
  ];
  engine.dispose();
  return { states, errors };
}

Object.assign(window, {
  __checkSteps: checkSteps,
  __mostAtDriver: mostAtDriver,
  __mostHeld: mostHeld,
  __refusal: refusal,
});
