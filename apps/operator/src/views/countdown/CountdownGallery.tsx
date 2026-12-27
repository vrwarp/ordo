import type { Media } from '@ordo/domain';
import { ALL_COUNTDOWNS, COUNTDOWNS, type CountdownInfo } from '@ordo/renderer/countdown/list.ts';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { countdownMedia } from '../../services/countdown.ts';
import { errorText, toast } from '../../state/toasts.ts';
import './countdown.css';
import { countdownThumb } from './thumb.ts';
import { FIVE_MINUTES, type When, WhenField } from './when.tsx';

/**
 * The countdown timers to choose from (design/38), by collection, under what they count. Choosing one draws its still
 * and gives its media item; the gallery closing meanwhile gives nothing.
 */
export function CountdownGallery(props: {
  when?: When;
  onWhen?: (w: When) => void;
  /** The one in use: marked, and where the keyboard starts. */
  current?: string;
  /** The recipe's variant to keep (`CountdownSpec.seed`). */
  seed?: number;
  /** Without the length or time on top: only another look is chosen. */
  lookOnly?: boolean;
  /** Something else to choose, before the timers. */
  children?: ReactNode;
  onPick: (media: Media, info: CountdownInfo) => void;
}) {
  const [own, setOwn] = useState<When>(props.when ?? FIVE_MINUTES);
  const when = props.when ?? own;
  const setWhen = (w: When) => {
    setOwn(w);
    props.onWhen?.(w);
  };
  const [busy, setBusy] = useState<string>();
  const [at, setAt] = useState(() => {
    const i = ALL_COUNTDOWNS.findIndex((c) => c.id === props.current);
    return Math.max(0, i);
  });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);

  const pick = async (c: CountdownInfo) => {
    if (busy) return;
    setBusy(c.id);
    try {
      const media = await countdownMedia({ v: 1, scene: c.id, seed: props.seed ?? 1, ...when });
      if (alive.current) props.onPick(media, c);
    } catch (e) {
      if (alive.current) toast(`Could not add the countdown: ${errorText(e)}`, 'error');
    } finally {
      if (alive.current) setBusy(undefined);
    }
  };

  /** By where the tiles are: the row's length follows the width. */
  const move = (key: string): number => {
    const boxes = tiles.current.map((b) => b?.getBoundingClientRect());
    const from = boxes[at];
    if (!from) return at;
    if (key === 'ArrowLeft') return Math.max(0, at - 1);
    if (key === 'ArrowRight') return Math.min(boxes.length - 1, at + 1);
    if (key === 'Home') return 0;
    if (key === 'End') return boxes.length - 1;
    const down = key === 'ArrowDown';
    let best = at;
    let least = Number.POSITIVE_INFINITY;
    boxes.forEach((b, i) => {
      if (!b || (down ? b.top <= from.top + 4 : b.top >= from.top - 4)) return;
      const far = Math.abs(b.top - from.top) * 4 + Math.abs(b.left - from.left);
      if (far < least) [best, least] = [i, far];
    });
    return best;
  };

  let n = -1;
  return (
    <div className="cd-gallery" data-gallery="countdown" aria-busy={!!busy}>
      {!props.lookOnly && <WhenField value={when} onChange={setWhen} disabled={!!busy} />}
      {props.children}
      <div
        className="cd-list"
        role="listbox"
        aria-label="Countdowns"
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          tiles.current[move(e.key)]?.focus();
        }}
      >
        {COUNTDOWNS.map((set) => (
          <div key={set.name} role="group" aria-label={set.name}>
            <div className="cd-set">{set.name}</div>
            <div className="cd-tiles">
              {set.timers.map((c) => {
                const i = ++n;
                return (
                  <button
                    key={c.id}
                    ref={(el) => {
                      tiles.current[i] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={c.id === props.current}
                    className="cd-tile"
                    tabIndex={i === at ? 0 : -1}
                    data-countdown={c.id}
                    title={`${c.about} ${c.end}`}
                    aria-disabled={!!busy}
                    onFocus={() => setAt(i)}
                    onClick={() => void pick(c)}
                  >
                    <span className="cd-pic" style={countdownThumb(c.id)}>
                      {busy === c.id && (
                        <span className="cd-busy" role="status">
                          Drawing…
                        </span>
                      )}
                    </span>
                    <span className="cd-name">{c.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
