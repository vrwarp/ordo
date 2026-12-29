/**
 * Google's terms ask for protection against a picture burning in. A slide may be up for an hour, so the whole picture
 * goes around a small square, a few pixels at a time, too slowly and too little to be seen.
 */
export const SHIFT_EVERY_MS = 3 * 60_000;
const PX = 3;
const STEPS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

export function shiftAt(step: number): [number, number] {
  const [x, y] = STEPS[step % STEPS.length]!;
  return [x * PX, y * PX];
}
