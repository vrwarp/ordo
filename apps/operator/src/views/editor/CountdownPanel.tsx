import type { CountdownSpec, Slide } from '@ordo/domain';
import { CountdownSettings } from '../countdown/CountdownSettings.tsx';
import { putCountdownOn, removeCountdownFrom } from './actions.ts';
import { pickCountdown } from './countdownPick.ts';

/** The side panel of a slide's countdown (design/38). */
export function CountdownPanel(props: { slide: Slide; spec: CountdownSpec; readOnly: boolean }) {
  const { slide, readOnly } = props;
  return (
    <div className="col" style={{ gap: 10 }} data-countdown-panel>
      <CountdownSettings
        key={slide.id}
        spec={props.spec}
        disabled={readOnly}
        onChange={(m) => putCountdownOn(slide.id, m.id)}
      />
      <span className="muted small">
        It starts when the slide comes up, on every screen at once, and starts again if you come back to it.
        Slides after this one with the same countdown go on counting.
      </span>
      <div>
        <button
          type="button"
          className="small danger"
          disabled={readOnly}
          onClick={() => {
            removeCountdownFrom(slide.id);
            pickCountdown(undefined);
          }}
        >
          Remove countdown
        </button>
      </div>
    </div>
  );
}
