import type { Transition, TransitionStyle } from '@ordo/domain';

/** The words for how a slide comes in (design/36), wherever a transition is chosen. */

export type Side = 'l' | 'r' | 'u' | 'd' | 'in' | 'out';
export type SideChoice = { value: Side; label: string };

export const FROM: SideChoice[] = [
  { value: 'l', label: 'From the left' },
  { value: 'r', label: 'From the right' },
  { value: 'u', label: 'From the top' },
  { value: 'd', label: 'From the bottom' },
];
const TURN: SideChoice[] = [
  { value: 'r', label: 'To the left' },
  { value: 'l', label: 'To the right' },
];
export const OPEN: SideChoice[] = [
  { value: 'out', label: 'From the middle' },
  { value: 'in', label: 'From the edges' },
];
export const STRIPS: SideChoice[] = [
  { value: 'u', label: 'Level' },
  { value: 'l', label: 'Upright' },
];

/** The transitions in the panel's order, with the sides each has (the first is what it starts with). */
export const TRANSITIONS: readonly {
  value: TransitionStyle['name'] | 'fade';
  label: string;
  dirs: SideChoice[];
}[] = [
  { value: 'fade', label: 'Crossfade', dirs: [] },
  { value: 'black', label: 'Fade through black', dirs: [] },
  { value: 'wipe', label: 'Wipe', dirs: FROM },
  { value: 'push', label: 'Push', dirs: [FROM[1]!, FROM[0]!, FROM[2]!, FROM[3]!] },
  { value: 'cover', label: 'Cover', dirs: [FROM[1]!, FROM[0]!, FROM[2]!, FROM[3]!] },
  {
    value: 'uncover',
    label: 'Uncover',
    dirs: [
      { value: 'l', label: 'To the left' },
      { value: 'r', label: 'To the right' },
      { value: 'u', label: 'To the top' },
      { value: 'd', label: 'To the bottom' },
    ],
  },
  { value: 'split', label: 'Split', dirs: [...OPEN, { value: 'u', label: 'From the middle, up and down' }] },
  { value: 'circle', label: 'Circle', dirs: OPEN },
  { value: 'diamond', label: 'Diamond', dirs: OPEN },
  { value: 'wedge', label: 'Wedge', dirs: [] },
  { value: 'wheel', label: 'Wheel', dirs: [] },
  { value: 'blinds', label: 'Blinds', dirs: STRIPS },
  { value: 'strips', label: 'Strips', dirs: [FROM[0]!, FROM[1]!] },
  { value: 'dissolve', label: 'Dissolve in squares', dirs: [] },
  { value: 'cube', label: 'Cube', dirs: TURN },
  { value: 'gallery', label: 'Gallery', dirs: TURN },
  { value: 'flip', label: 'Flip', dirs: TURN },
];

export type TransitionPick = 'inherit' | 'cut' | (typeof TRANSITIONS)[number]['value'];

export const pickOf = (t: Transition | undefined): TransitionPick =>
  !t ? 'inherit' : t.kind === 'cut' ? 'cut' : (t.style?.name ?? 'fade');

/** The transition for a pick, with the time of the one before it. */
export function transitionFor(pick: TransitionPick, was: Transition | undefined): Transition | undefined {
  if (pick === 'inherit') return undefined;
  if (pick === 'cut') return { kind: 'cut' };
  const ms = was?.kind === 'crossfade' ? was.ms : undefined;
  if (pick === 'fade') return { kind: 'crossfade', ms: ms ?? 300 };
  const dir = TRANSITIONS.find((x) => x.value === pick)?.dirs[0]?.value;
  // A crossfade's 0.3 s is too quick to see a slide turn.
  const slow = was?.kind === 'crossfade' && was.style ? was.ms : Math.max(ms ?? 0, 750);
  return { kind: 'crossfade', ms: slow, style: { name: pick, ...(dir ? { dir } : {}) } };
}
