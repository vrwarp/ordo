import { type LiveState, type Look, type Output, stageTimerView } from '@ordo/domain';
import { Check } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { controller } from '../../services/controller.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { setUi, useUi } from '../../state/ui.ts';
import { WhenField } from '../countdown/when.tsx';

/** The stage screens whose look leaves the timer out, when that is all of them: else somebody on the stage sees it. */
export function stagesWithoutTimer(state: LiveState, outputs: readonly Output[], looks: readonly Look[]) {
  const stages = outputs.filter((o) => o.enabled && o.kind === 'stage');
  const shows = (o: Output) =>
    // A service keeps the looks it began with.
    (state.resolved?.looks?.find((l) => l.id === o.lookId) ?? looks.find((l) => l.id === o.lookId))?.layers
      .props.elapsed !== false;
  return stages.some(shows) ? [] : stages;
}

/** The speaker's timer in the Timers tab: a length typed here, on the stage alone, counting on past zero. */
export function StageTimerCard({ now }: { now: number }) {
  const ctl = controller();
  const state = useLive((s) => s.state);
  const { outputs, looks } = useLibrary((s) => s.data.settings);
  const { stageTimerMs, stageTimerWarn } = useUi();
  const t = state.stageTimer;
  const view = t && stageTimerView(t, now);
  const begun = !!t && (t.running || t.elapsedMs > 0);
  const warn = t ? t.warn : stageTimerWarn;
  const without = t ? stagesWithoutTimer(state, outputs, looks) : [];
  return (
    <div className="col" style={{ gap: 6 }} data-stage-timer>
      <div className="prop-section-title" style={{ margin: 0 }}>
        <span>Stage timer</span>
        <b className={`mono stage-timer-left ${view?.tone ?? ''}`} data-stage-timer-left>
          {view?.text ?? '--:--'}
        </b>
      </div>
      <WhenField
        lengthOnly
        value={{ lengthMs: begun ? t.lengthMs : stageTimerMs }}
        disabled={begun}
        onChange={(w) => w.lengthMs !== undefined && setUi({ stageTimerMs: w.lengthMs })}
      />
      <div className="row" style={{ gap: 6 }}>
        {t?.running ? (
          <button
            type="button"
            className="primary small"
            onClick={() => ctl?.stageTimer({ k: 'stageTimer.stop' })}
          >
            <Icon name="stop" size={11} /> Stop
          </button>
        ) : begun ? (
          <button
            type="button"
            className="primary small"
            onClick={() => ctl?.stageTimer({ k: 'stageTimer.resume' })}
          >
            <Icon name="play" size={11} /> Resume
          </button>
        ) : (
          <button
            type="button"
            className="primary small"
            onClick={() =>
              ctl?.stageTimer({ k: 'stageTimer.start', lengthMs: useUi.getState().stageTimerMs, warn })
            }
          >
            <Icon name="play" size={11} /> Start
          </button>
        )}
        <button
          type="button"
          className="small"
          disabled={!begun}
          title="Back to the whole length, stopped"
          onClick={() => ctl?.stageTimer({ k: 'stageTimer.reset' })}
        >
          <Icon name="restart" size={11} /> Reset
        </button>
        <button
          type="button"
          className="small"
          disabled={!t}
          title="Take the timer off the stage"
          onClick={() => ctl?.stageTimer({ k: 'stageTimer.clear' })}
        >
          <Icon name="close" size={11} /> Remove
        </button>
      </div>
      <Check
        label="Turn amber near the end"
        value={warn}
        onChange={(on) => {
          setUi({ stageTimerWarn: on });
          if (t) ctl?.stageTimer({ k: 'stageTimer.warn', on });
        }}
      />
      {without.length > 0 ? (
        <span className="small" role="status" style={{ color: 'var(--amber)' }}>
          Not on the stage: the look of {without.map((o) => o.name).join(' and ')} has the stage timer turned
          off.
        </span>
      ) : (
        <span className="muted small">Shows on the stage only.</span>
      )}
    </div>
  );
}
