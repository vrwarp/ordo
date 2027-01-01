import { samplePicture } from '../../lib/samplePicture.ts';
import type { Presentation } from '@ordo/domain';
import { useMemo, useState } from 'react';
import { useLibrary } from '../../state/library.ts';
import { SlidePic } from '../../views/editor/DeckTools.tsx';
import { bringFonts, joinSlides } from '../../views/editor/fileSlides.ts';
import { templatesIn } from '../templates.ts';

/** "From a template" on a phone (design/28 §2.10): one slide of one, as it looks there, for a deck that looks otherwise. */
export function TemplateSlides({ p, onDone }: { p: Presentation; onDone: () => void }) {
  const all = useLibrary((s) => s.data.presentations);
  const templates = useMemo(() => templatesIn(all).filter((t) => t.id !== p.id), [all, p.id]);
  const [open, setOpen] = useState<string>();
  if (!templates.length) return null;
  const t = templates.find((x) => x.id === open);
  return (
    <section className="ph-templates" data-phone-templates>
      <h3>{t ? t.title : 'From a template'}</h3>
      {t ? (
        <>
          <div className="layout-grid">
            {t.sections
              .flatMap((s) => s.slides)
              .filter((s) => !s.hidden)
              .map((slide, i) => (
                <button
                  key={slide.id}
                  type="button"
                  className="layout-tile"
                  aria-label={`Slide ${i + 1} of ${t.title}`}
                  onClick={() => {
                    onDone();
                    if (joinSlides([{ slide, deck: t }])) void bringFonts(p.id, [t.id]);
                  }}
                >
                  <SlidePic slide={samplePicture(t, slide)} deck={t} />
                  <span>{i + 1}</span>
                </button>
              ))}
          </div>
          <button type="button" onClick={() => setOpen(undefined)}>
            Other templates
          </button>
        </>
      ) : (
        <div className="ph-template-names">
          {templates.map((x) => (
            <button key={x.id} type="button" onClick={() => setOpen(x.id)}>
              {x.title}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
