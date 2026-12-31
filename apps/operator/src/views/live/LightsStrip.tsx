import { lightsBehind } from '@ordo/live-state';
import { Icon } from '../../components/Icons.tsx';
import { lightsWords, scenesJumpedOver } from '../../lib/triggers.ts';
import { controller } from '../../services/controller.ts';
import { useLive } from '../../state/live.ts';

/**
 * The lights and what is live do not go together (design/47 §5): a section was jumped over, or somebody went back. Ordo
 * knows what it sent and not what is lit, so it says that and leaves the rest to whoever sees the stage.
 */
export function LightsStrip() {
  const s = useLive((x) => x.state);
  const behind = lightsBehind(s);
  if (!behind) return null;
  const steps = s.resolved?.midiPresets?.map((p) => p.step);
  const where = scenesJumpedOver(s);
  return (
    <section className="music-strip" aria-label="Lights" data-lights-strip={behind}>
      <Icon name="lights" size={14} />
      <strong>{lightsWords(behind)}</strong>
      <span className="muted small ellipsis">
        {behind > 0
          ? where.length
            ? `${where.join(', ')} ${where.length > 1 ? 'were' : 'was'} jumped over`
            : 'Something with a light change was jumped over'
          : 'You went back; ordo leaves the lights where they are'}
      </span>
      <span className="spacer" />
      {steps?.includes('prev') && (
        <button type="button" className="small" onClick={() => controller()?.stepLights(-1)}>
          Previous scene
        </button>
      )}
      {steps?.includes('next') && (
        <button type="button" className="small" onClick={() => controller()?.stepLights(1)}>
          Next scene
        </button>
      )}
      <button
        type="button"
        className="small ghost"
        title="Somebody set them at the desk, or they are right as they are"
        onClick={() => controller()?.stepLights(0)}
      >
        The lights are right
      </button>
    </section>
  );
}
