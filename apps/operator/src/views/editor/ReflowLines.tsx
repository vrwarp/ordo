import type { Presentation } from '@ordo/domain';
import { REFLOW_MAX, REFLOW_MIN } from './ops/song.ts';
import { reflowNow } from './songActions.ts';

/**
 * B4 Re-flow lyrics (design/27 §11 item 16): every section joined and cut again every n lines, written to
 * `linesPerSlide`. A section whose later slides carry their own settings is left as it is, and the toast says how
 * many. One undo step. Shown only while the editor's `songTools` (default `SONG_TOOLS_ON`) is on.
 */
export function ReflowLines({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  const options = Array.from({ length: REFLOW_MAX - REFLOW_MIN + 1 }, (_, i) => REFLOW_MIN + i);
  const now = p.linesPerSlide;
  return (
    <label className="row small" style={{ alignItems: 'center', gap: 6 }} data-song-tools="reflow">
      <span className="muted">Lines per slide:</span>
      <select
        value=""
        disabled={readOnly}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (n) reflowNow(n);
        }}
        title="Cut the whole song again to this many lines on a slide"
      >
        <option value="">{now ? `${now}` : 'Choose'}</option>
        {options.map((n) => (
          <option key={n} value={n}>
            Re-flow to {n} line{n === 1 ? '' : 's'}
          </option>
        ))}
      </select>
    </label>
  );
}
