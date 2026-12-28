import type { BandDoc, BandNow, LastPlayed } from '@ordo/domain';
import type { BandTalk } from '@ordo/client';
import { create } from 'zustand';

/** What Booth knows of the band: notes and marks, what was played, who is here. `services/band.ts` fills it. */
export type BandState = {
  /** Counts up with everything that is heard. */
  v: number;
  docs: readonly BandDoc[];
  played: Readonly<Record<string, LastPlayed>>;
  now: BandNow;
  talk?: BandTalk;
  /** The hub's stream is heard. */
  hub: boolean;
};
export const useBand = create<BandState>(() => ({
  v: 0,
  docs: [],
  played: {},
  now: { live: { items: [] } },
  hub: false,
}));
