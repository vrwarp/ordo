/**
 * B5 Part A, "Make shapes editable" (Q62, Q91): under a selected picture of shapes, the button that asks the hub to turn it
 * back into its shapes in its place (a one-slide re-import with `unpicture`, `pptxJobs.ts` `startReimport`). The rest of
 * the slide stays, so there is no confirm dialog (History keeps the slide as it was). Disabled under the live lock, while a
 * re-import of the presentation runs, and in read-only; hidden while the feature is off (`canUnpicture`).
 */
import type { Presentation, SlideObject } from '@ordo/domain';
import { canUnpicture, RASTER_UNPICTURE_BUTTON, RASTER_UNPICTURE_HINT } from '../../lib/pptxRaster.ts';
import { reimportRunning, startReimport, useReimport } from './pptxJobs.ts';

export function RasterPictureNote({
  o,
  draft,
  slideId,
  readOnly,
}: {
  o: SlideObject;
  draft: Presentation | undefined;
  slideId: string;
  readOnly: boolean;
}) {
  const run = useReimport((s) => (draft ? s.runs[draft.id] : undefined));
  if (!draft || !canUnpicture(o, draft)) return null;
  const busy = reimportRunning(run);
  return (
    <div className="col" style={{ gap: 4 }} data-unpicture>
      <button
        type="button"
        className="small"
        disabled={readOnly || busy}
        onClick={() =>
          void startReimport(draft, { slideIds: [slideId], unpicture: o.id }, 'unpicture', slideId)
        }
      >
        {RASTER_UNPICTURE_BUTTON}
      </button>
      <span className="muted small">{RASTER_UNPICTURE_HINT}</span>
    </div>
  );
}
