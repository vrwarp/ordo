/** Words that a new picture, video or countdown behind them may hide: help is offered, never put on unasked. */
import { fileUrl } from '@ordo/client';
import type { Presentation, TextObject } from '@ordo/domain';
import { stillHash } from '../../../services/thumbs.ts';
import { useLibrary } from '../../../state/library.ts';
import { toast } from '../../../state/toasts.ts';
import { change, useEditor } from '../editorStore.ts';
import { samplesUnder } from '../mediaSamples.ts';
import { atRisk, onPicture } from '../ops/readableText.ts';
import { getSlide, updateObject } from '../ops.ts';
import { contrastBackground, textContrast } from '../textContrast.ts';

/** The most slides looked at: a picture put on every slide of a long deck. */
const MOST = 60;

/** The boxes of slide `slideId` of `p` that are hard to read on the picture behind them, each as it would be read there. */
async function hardToRead(p: Presentation, slideId: string): Promise<TextObject[]> {
  const s = getSlide(p, slideId);
  const under = s && contrastBackground(p, s);
  const hash =
    under?.media && stillHash(useLibrary.getState().data.media.find((m) => m.id === under.media!.id));
  if (!s || !under?.media || !hash) return [];
  const out: TextObject[] = [];
  for (const o of atRisk(p, s)) {
    const samples = await samplesUnder(fileUrl(hash), under.media, o.box);
    if (samples && !textContrast(o.style, under.bg, samples).ok) out.push(onPicture(p, s, o, samples));
  }
  return out;
}

/** After `was` became the open deck with a picture behind slides: says where words are hard to read, and helps. */
export async function offerReadable(was: Presentation | undefined): Promise<void> {
  const now = useEditor.getState().draft;
  if (!was || !now || was === now || now.id !== was.id) return;
  const old = new Set(was.sections.flatMap((x) => x.slides));
  const open = useEditor.getState().slideId;
  // The deck's own background is on slides that did not change themselves.
  const every = was.backgroundMediaId !== now.backgroundMediaId;
  const slides = now.sections
    .flatMap((x) => x.slides)
    .filter((s) => every || !old.has(s))
    .sort((a, b) => Number(b.id === open) - Number(a.id === open))
    .slice(0, MOST);
  const found: { slideId: string; boxes: TextObject[] }[] = [];
  for (const s of slides) {
    const boxes = await hardToRead(now, s.id);
    if (boxes.length) found.push({ slideId: s.id, boxes });
  }
  // Undone or changed since: what was found is no longer so.
  const then = useEditor.getState().draft;
  const same = ({ slideId, boxes }: (typeof found)[number]) => {
    const [a, b] = [getSlide(now, slideId), then?.id === now.id ? getSlide(then, slideId) : undefined];
    if (!then || !a || !b || contrastBackground(now, a).media?.id !== contrastBackground(then, b).media?.id)
      return false;
    return boxes.every(({ id }) => {
      const [x, y] = [a, b].map((s) => s.objects.find((o) => o.id === id));
      return y?.type === 'text' && x?.type === 'text' && JSON.stringify(x.style) === JSON.stringify(y.style);
    });
  };
  if (!found.length || !found.every(same)) return;
  toast('The text may be hard to read on this background.', 'info', 12_000, {
    label: 'Make it readable',
    run: () =>
      change((p) =>
        found.reduce(
          (q, { slideId, boxes }) =>
            boxes.reduce(
              (r, { id, style, runs }) =>
                updateObject(r, slideId, id, (o) =>
                  o.type === 'text' ? { ...o, style, ...(runs ? { runs } : {}) } : o,
                ),
              q,
            ),
          p,
        ),
      ),
  });
}
