import { useState } from 'react';
import { api, demoWithoutHub } from '@ordo/client';
import type { Plan } from '@ordo/domain';
import { confirmDialog } from '../../components/Confirm.tsx';
import { ReadyHost } from '../../components/ReadyItem.tsx';
import { useLivePlanId } from '../../hooks.ts';
import { canOptInBooth, setBoothOptIn, useCapabilities, useProfile } from '../../lib/capabilities.ts';
import { removeLocal, useLibrary } from '../../state/library.ts';
import { discardPlanDraft } from '../../state/planOutbox.ts';
import { currentRole } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { goBackOr, previousAppHash } from '@ordo/client/historyLayers.ts';
import { navigate } from '../../useRoute.ts';
import { KEPT_30, saidTrashed } from '../../services/trash.ts';
import { STANDALONE_BOOTH_NOTICE } from '../settings/GeneralPage.tsx';
import { BandHome } from '../band/BandHome.tsx';
import { PastServices } from './PastServices.tsx';
import { PlanEditor } from './PlanEditor.tsx';
import { PlansBrowser } from './PlansBrowser.tsx';
import { useFiling } from './useFiling.tsx';
import { useMakePlan } from './useMakePlan.ts';

/**
 * Two-level Plans workspace:
 * - Level 1 (`#/plans`): Hybrid visual PlansBrowser (Live & Upcoming aligned + Masonry Recent & Other + Folders).
 * - Level 2 (`#/plans/:id`, or `#/plans/:id/:itemId` with that item selected): Focused 2-pane PlanEditor with `← Plans` back navigation.
 */
export function PlansView({ id, itemId }: { id?: string; itemId?: string }) {
  const lib = useLibrary((s) => s.data);
  const plans = lib.plans;
  const folders = lib.planFolders;
  const { filing, dialog } = useFiling();
  const liveId = useLivePlanId();
  const role = currentRole();
  const caps = useCapabilities((s) => s.caps);
  const profile = useProfile(role);
  const noteGoLive = role === 'operate' && profile === 'edit';
  const optInEligible = noteGoLive && canOptInBooth(caps);
  const current = id ? plans.find((p) => p.id === id) : undefined;
  const [past, setPast] = useState(false);
  const [ready, setReady] = useState(false);
  const [standaloneNotice, setStandaloneNotice] = useState(false);
  const runsHere = role === 'operate' && profile === 'full' && !demoWithoutHub();
  const make = useMakePlan((p) => navigate({ name: 'plans', id: p.id }));

  const del = async (p: Plan) => {
    if (
      !(await confirmDialog(
        'Delete plan',
        `Delete “${p.name}”?${demoWithoutHub() ? '' : ` ${KEPT_30}`}`,
        'Delete',
        true,
      ))
    )
      return;
    try {
      await api(`/plans/${p.id}`, { method: 'DELETE' });
      discardPlanDraft(p.id);
      removeLocal('plans', p.id);
      void saidTrashed(p.id, p.name);
      if (p.id === current?.id) navigate({ name: 'plans' });
    } catch (e) {
      toast(`Could not delete the plan: ${errorText(e)}`, 'error');
    }
  };

  const editor = (p: Plan) => (
    <PlanEditor
      key={p.id}
      plan={p}
      itemId={itemId}
      live={p.id === liveId}
      livePlanName={liveId ? plans.find((x) => x.id === liveId)?.name : undefined}
      canOperate={role === 'operate' && profile === 'full'}
      onBack={() => (previousAppHash() === '#/plans' ? goBackOr('#/plans') : navigate({ name: 'plans' }))}
      onDuplicate={() => void make.duplicate(p)}
      onDelete={() => void del(p)}
      onMove={folders.length ? () => filing.ask({ plan: p }) : undefined}
    />
  );

  const enableBooth = () => {
    if (caps.standalone) {
      setStandaloneNotice(true);
      toast(STANDALONE_BOOTH_NOTICE, 'warn', 8000);
      return;
    }
    if (setBoothOptIn(true)) {
      toast('Booth mode is on for this device. You can go live now.', 'ok');
    }
  };

  return (
    <>
      {current ? (
        noteGoLive ? (
          <div style={{ display: 'grid', gridTemplateRows: 'auto 1fr', height: '100%' }}>
            <div className="muted small go-live-note row wrap" style={{ gap: 8, alignItems: 'center' }}>
              <span data-go-live-note>Go live from the booth computer.</span>
              {optInEligible && (
                <button type="button" className="btn-sm" data-opt-in-booth onClick={enableBooth}>
                  Use this device as a booth
                </button>
              )}
              {standaloneNotice && (
                <span className="banner amber" data-standalone-booth-notice role="status">
                  {STANDALONE_BOOTH_NOTICE}
                </span>
              )}
            </div>
            <div style={{ minHeight: 0 }}>{editor(current)}</div>
          </div>
        ) : (
          editor(current)
        )
      ) : (
        <PlansBrowser
          plans={plans}
          folders={folders}
          filing={filing}
          presentations={lib.presentations}
          media={lib.media}
          liveId={liveId}
          busy={make.busy}
          notFoundId={id}
          onOpen={(pid) => navigate({ name: 'plans', id: pid })}
          onCreate={(name) => void make.create(name)}
          onDuplicate={(p) => void make.duplicate(p)}
          onDelete={(p) => void del(p)}
          top={demoWithoutHub() ? undefined : <BandHome plans={plans} />}
          onPast={demoWithoutHub() ? undefined : () => setPast(true)}
          onReady={runsHere ? () => setReady(true) : undefined}
        />
      )}
      {ready && <ReadyHost onClose={() => setReady(false)} />}
      {dialog}
      {past && (
        <PastServices onClose={() => setPast(false)} onMade={(p) => navigate({ name: 'plans', id: p.id })} />
      )}
    </>
  );
}
