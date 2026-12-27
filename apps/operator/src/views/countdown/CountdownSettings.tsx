import type { CountdownSpec, Media } from '@ordo/domain';
import { countdownInfo } from '@ordo/renderer/countdown/list.ts';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { countdownMedia } from '../../services/countdown.ts';
import { errorText, toast } from '../../state/toasts.ts';
import './countdown.css';
import { CountdownGallery } from './CountdownGallery.tsx';
import { CountdownPreview } from './CountdownPreview.tsx';
import { sameWhen, type When, WhenField } from './when.tsx';

const whenOf = (c: CountdownSpec): When =>
  c.lengthMs === undefined ? { timeOfDay: c.timeOfDay ?? '10:00' } : { lengthMs: c.lengthMs };

/** Typing a length is a few changes in a row: only the last is drawn and saved. */
const SETTLE_MS = 700;

/**
 * A drawn countdown's settings, the same on a slide and in a playlist (design/38): it runs in the preview, and each
 * change gives another media item (`countdownMedia`), which `onChange` puts in the place of this one.
 */
export function CountdownSettings(props: {
  spec: CountdownSpec;
  disabled: boolean;
  onChange: (media: Media) => void;
}) {
  const { spec, disabled } = props;
  const info = countdownInfo(spec.scene);
  const [when, setWhen] = useState<When>(() => whenOf(spec));
  const [seed, setSeed] = useState(spec.seed);
  const [choosing, setChoosing] = useState(false);
  const [end, setEnd] = useState(0);
  const [saving, setSaving] = useState(false);
  const change = useRef(props.onChange);
  change.current = props.onChange;
  const turn = useRef(0);
  const stored = JSON.stringify(spec);
  const now = useRef(spec);
  now.current = spec;
  // Another countdown, or this one changed elsewhere (undo): the fields say what it is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the settings, not the object that holds them
  useEffect(() => {
    turn.current++;
    setSaving(false);
    setWhen(whenOf(spec));
    setSeed(spec.seed);
  }, [stored]);
  useEffect(
    () => () => {
      turn.current++;
    },
    [],
  );

  const wanted: CountdownSpec = { v: 1, scene: spec.scene, seed, ...when };
  const differs = seed !== spec.seed || !sameWhen(when, whenOf(spec));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `differs` follows from the three
  useEffect(() => {
    if (!differs || disabled) return;
    const mine = ++turn.current;
    const timer = setTimeout(async () => {
      setSaving(true);
      try {
        const m = await countdownMedia(wanted);
        if (mine === turn.current) change.current(m);
      } catch (e) {
        if (mine !== turn.current) return;
        toast(`Could not change the countdown: ${errorText(e)}`, 'error');
        setWhen(whenOf(now.current));
        setSeed(now.current.seed);
      } finally {
        if (mine === turn.current) setSaving(false);
      }
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [when.lengthMs, when.timeOfDay, seed, disabled]);

  return (
    <div className="cd-settings" data-countdown-settings={spec.scene}>
      <CountdownPreview spec={wanted} end={end} />
      <div className="cd-fields">
        <div className="row wrap" style={{ gap: 6 }}>
          <b className="grow">{info?.name ?? 'Countdown'}</b>
          <span className="muted small" role="status">
            {saving ? 'Saving…' : ''}
          </span>
        </div>
        {info && <span className="muted small">{info.about}</span>}
        <WhenField value={when} onChange={setWhen} disabled={disabled} />
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="small" onClick={() => setEnd((n) => n + 1)}>
            <Icon name="play" size={12} />
            Play the ending
          </button>
          <button
            type="button"
            className="small"
            disabled={disabled}
            aria-expanded={choosing}
            onClick={() => setChoosing((c) => !c)}
          >
            {choosing ? 'Close the list' : 'Choose another…'}
          </button>
          <button
            type="button"
            className="small ghost"
            disabled={disabled}
            title="The same countdown, with what is left to chance in it drawn anew"
            onClick={() => setSeed((s) => (s % 9999) + 1)}
          >
            Draw it differently
          </button>
        </div>
      </div>
      {choosing && !disabled && (
        <CountdownGallery
          lookOnly
          when={when}
          seed={seed}
          current={spec.scene}
          onPick={(m) => {
            setChoosing(false);
            props.onChange(m);
          }}
        />
      )}
    </div>
  );
}
