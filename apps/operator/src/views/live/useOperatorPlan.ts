import {
  type Cue,
  expandCues,
  withCarried,
  type Media,
  type Plan,
  type Presentation,
  shownDeck,
  withSongTitleSlide,
} from '@ordo/domain';
import { useMemo } from 'react';
import type { MissingDeck } from '../../lib/leftOut.ts';
import type { LibraryData } from '../../lib/libraryData.ts';
import { pickDefaultPlan } from '../../lib/plans.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { useMissingDecks } from '../../state/planCheck.ts';
import { usePlanOutbox } from '../../state/planOutbox.ts';
import { useUi } from '../../state/ui.ts';

export type OperatorPlan = {
  plan?: Plan;
  live: boolean;
  cues: Cue[];
  presentation: (id: string) => Presentation | undefined;
  media: (id: string) => Media | undefined;
  /** On a hub with accounts, before the service: why Booth does not have a deck (design/34 §4.4). */
  missing?: (deck: string) => MissingDeck | undefined;
};

/** A plan of the library with the cues it would have as a service. */
export function previewPlan(
  plan: Plan | undefined,
  lib: LibraryData,
  missing?: OperatorPlan['missing'],
): OperatorPlan {
  const presMap: Record<string, Presentation> = {};
  for (const p of lib.presentations) {
    presMap[p.id] = shownDeck(
      withSongTitleSlide(p, {
        themes: lib.themes,
        ccliLicense: lib.settings.general.ccliLicense,
      }),
    );
  }
  const mediaMap: Record<string, Media> = {};
  for (const m of lib.media) mediaMap[m.id] = m;
  const cues = plan
    ? expandCues({
        plan: withCarried(plan, lib.settings),
        presentations: presMap,
        media: mediaMap,
      })
    : [];
  return {
    plan,
    live: false,
    cues,
    presentation: (id) => presMap[id],
    media: (id) => mediaMap[id],
    ...(missing ? { missing } : {}),
  };
}

/**
 * The plan the operator view shows: the live one (from live state) while a service is live,
 * otherwise the selected library plan (or next upcoming service) previewed with the same cue expansion
 * and reflecting any in-flight local draft from `planOutbox`.
 */
export function useOperatorPlan(): OperatorPlan {
  const state = useLive((s) => s.state);
  const lib = useLibrary((s) => s.data);
  const selectedId = useUi((s) => s.selectedPlanId);
  const outbox = usePlanOutbox((s) => s.entries);
  const running = state.mode === 'live' && !!state.resolved;
  const missing = useMissingDecks(running ? undefined : pickDefaultPlan(lib.plans, selectedId)?.id);
  return useMemo(() => {
    if (state.mode === 'live' && state.resolved) {
      const r = state.resolved;
      const libMedia = new Map(lib.media.map((m) => [m.id, m]));
      return {
        plan: r.plan,
        live: true,
        cues: state.cues,
        presentation: (id) => r.presentations[id],
        media: (id) => r.media[id] ?? libMedia.get(id),
      };
    }
    const base = pickDefaultPlan(lib.plans, selectedId);
    const plan = base ? (outbox[base.id]?.draft ?? base) : undefined;
    return previewPlan(plan, lib, missing);
  }, [state.mode, state.resolved, state.cues, lib, selectedId, outbox, missing]);
}
