import type { LiveState } from './live.ts';
import type { Look, Output } from './schemas.ts';

/**
 * The look a screen shows: its own, or on a stage screen the one that the section in the service has put up (design/47 §7).
 * Every place that draws or says something of a stage screen asks here.
 */
export function shownLookId(
  output: Pick<Output, 'kind' | 'lookId' | 'ownLayout'>,
  s: Pick<LiveState, 'stageLook' | 'resolved'>,
  looks: readonly Look[] | undefined,
): string {
  const { stageLook } = s;
  if (!stageLook || output.ownLayout) return output.lookId;
  const isStage = (id: string) =>
    (s.resolved?.looks?.find((l) => l.id === id) ?? looks?.find((l) => l.id === id))?.kind === 'stage';
  if (!isStage(stageLook)) return output.lookId;
  return output.kind === 'stage' || isStage(output.lookId) ? stageLook : output.lookId;
}

/** That look, as the service has it, else as the settings do. */
export function shownLook(
  output: Pick<Output, 'kind' | 'lookId' | 'ownLayout'>,
  s: Pick<LiveState, 'stageLook' | 'resolved'>,
  looks: readonly Look[],
): Look | undefined {
  const id = shownLookId(output, s, looks);
  return s.resolved?.looks?.find((l) => l.id === id) ?? looks.find((l) => l.id === id);
}
