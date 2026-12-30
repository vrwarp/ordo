export { createMotionEngine, type MotionEngine, type MotionEngineOpts, nextGrace } from './engine.ts';
export { MOTION_SCENES, type MotionPreset, presetSpec } from './scenes.ts';
export { MOTION_HEIGHT, MOTION_LOOP, MOTION_START, MOTION_WIDTH } from './size.ts';
export { type MotionScene, motionScene } from './spec.ts';
export {
  stepSwell,
  SWELL_DEFAULT,
  SWELL_DOWN_MS,
  SWELL_SECTIONS,
  SWELL_UP_MS,
  swellLevel,
} from './swell.ts';
