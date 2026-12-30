/**
 * What every part of the program must agree on about a generated background's picture (design/32), apart from the
 * drawing so that a worker that only places the picture does not carry the shaders.
 */

/**
 * The picture time (ms) of the still and of the first frame a screen shows. A generated background is a function
 * of its recipe and a time, with nothing kept from frame to frame, so a screen that starts at this time starts
 * from the very still under it.
 */
export const MOTION_START = 1_700_000_000_000;

/**
 * The version of a new recipe (`GeneratedSpec.v`): from 3 on light and shadow move as a whole, from 2 on it is drawn
 * with real light, 1 is as in 0.18.0.
 */
export const MOTION_RECIPE = 3;

/** The size a generated background is drawn at, still and moving; the screen's fit scales it like any picture. */
export const MOTION_WIDTH = 1920;
export const MOTION_HEIGHT = 1080;

/** Medium quality: the layers are drawn at a third of the picture's height and width, only the last pass in full. */
export const MOTION_DIVIDE = 3;

/**
 * A generated background as a video that goes round, for a TV that cannot draw it (design/46 §8): small, but with its
 * layers as large as on every screen (`divide` 1). `v`: another one when the same recipe would give another video.
 */
export const MOTION_LOOP = { v: 1, ms: 120_000, fps: 30, width: 640, height: 360, divide: 1 } as const;
