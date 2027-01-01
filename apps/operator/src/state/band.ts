import type { BandDoc, BandNow, LastPlayed } from '@ordo/domain';
import type { BandTalk } from '@ordo/client';
import type { BandLeft } from '@ordo/protocol';
import { create } from 'zustand';

/** What Booth knows of the band: notes and marks, what was played, who is here. `services/band.ts` fills it. */
export type BandState = {
  /** Counts up with everything that is heard. */
  v: number;
  docs: readonly BandDoc[];
  played: Readonly<Record<string, LastPlayed>>;
  now: BandNow;
  /** What practices and services have left to decide. */
  left: readonly BandLeft[];
  /** "What was different" is open for this plan, over whatever page is up (services/afterEnd.ts). */
  after?: string;
  talk?: BandTalk;
  /** The hub's stream is heard. */
  hub: boolean;
};
export const useBand = create<BandState>(() => ({
  v: 0,
  docs: [],
  played: {},
  now: { live: { items: [] } },
  left: [],
  hub: false,
}));
