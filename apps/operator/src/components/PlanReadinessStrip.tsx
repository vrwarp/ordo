import type { Media, Plan, Presentation } from '@ordo/domain';
import type { ReactNode } from 'react';
import type { MissingDeck } from '../lib/leftOut.ts';
import { computePlanReadiness } from '../lib/plans.ts';
import { planSendsLights } from '../lib/triggers.ts';
import { useLibrary } from '../state/library.ts';
import { useTriggerNames } from './PartFields.tsx';

/**
 * Pre-service readiness summary shown on both Plans and Live (Preview), with an optional `offlineSlot` for
 * `OfflineControl`, so both screens share one readiness surface while keeping this component compact-safe (no live
 * controller imports). `note` is one more line the page has to say about this plan.
 */
export function PlanReadinessStrip({
  plan,
  presentations,
  media,
  unsavedItems,
  missing,
  waiting = [],
  late = [],
  note,
  offlineSlot,
  midiOff,
}: {
  plan: Plan;
  presentations: readonly Presentation[];
  media: readonly Media[];
  unsavedItems: Record<string, unknown>;
  /** On a hub with accounts: why Booth does not have a deck (state/planCheck.ts). */
  missing?: (deck: string) => MissingDeck | undefined;
  /** Changes to its decks that are not in them yet (lib/waitingDrafts.ts). */
  waiting?: readonly string[];
  /** What a phone changed in the last day (lib/waitingDrafts.ts): news, with nothing to put right. */
  late?: readonly string[];
  note?: string;
  offlineSlot?: ReactNode;
  /** This computer would send the lights and its MIDI is off. */
  midiOff?: boolean;
}) {
  const { music, serviceParts: parts } = useLibrary((s) => s.data.settings);
  const names = useTriggerNames();
  const issues = [
    ...computePlanReadiness(plan, presentations, media, unsavedItems, missing, music, {
      parts,
      names,
    }),
    ...(midiOff && planSendsLights(plan, parts)
      ? [{ level: 'warn' as const, text: 'MIDI is off on this computer: no lights are sent' }]
      : []),
    ...waiting.map((text) => ({ level: 'warn' as const, text })),
  ];
  const status = issues.length === 0 ? 'ok' : issues.some((i) => i.level === 'error') ? 'error' : 'warn';

  // Nothing wrong and nothing to offer: no strip.
  if (status === 'ok' && !offlineSlot && !note && !late.length) return null;

  return (
    <div className={`readiness col ${status}`} data-readiness={status}>
      {note && <div className="muted">{note}</div>}
      {status !== 'ok' && (
        <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
          <span className={`dot sm ${status === 'error' ? 'red' : 'amber'}`} />
          <span className="grow">{issues.map((i) => i.text).join(' · ')}</span>
        </div>
      )}
      {late.length > 0 && (
        <div className="muted" data-late-changes={late.length}>
          {late.join(' · ')}
        </div>
      )}
      {offlineSlot}
    </div>
  );
}
