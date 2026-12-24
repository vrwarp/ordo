import { dressing, EVERY_LAYOUT, type DeckLayout, type Presentation, type Slide } from '@ordo/domain';
import { useMemo } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { SlidePic } from './DeckTools.tsx';
import { change, selectSlide, useEditor } from './editorStore.ts';
import { addLayout, hasNumbers, removeLayout, setNumbers, updateLayout, withLayouts } from './ops/layouts.ts';

/** Opens the deck's layouts on the canvas, at the one of the open slide or at "Every slide". */
export function editLayouts(at?: string): void {
  const { draft, slideId } = useEditor.getState();
  const of = at ?? draft?.sections.flatMap((s) => s.slides).find((s) => s.id === slideId)?.layout;
  change(withLayouts);
  const layouts = useEditor.getState().draft?.meta.layouts;
  const open = layouts?.find((l) => l.id === of) ?? layouts?.[0];
  if (open) selectSlide(open.slide.id);
}

/** A layout as its slides show it: with what is on every slide. */
export function layoutArtOf(p: Presentation, l: DeckLayout): ReturnType<typeof dressing> {
  const every = p.meta.layouts?.find((x) => x.id === EVERY_LAYOUT);
  if (!every || l.id === EVERY_LAYOUT || l.plain) return { art: [], at: 0 };
  const { layout: _own, ...bare } = l.slide;
  return dressing({ meta: { ...p.meta, layouts: [every] } }, bare, 1);
}

/** The deck's layouts in place of its slides (design/31 W13): one opens on the canvas and is edited there. */
export function LayoutsPanel({
  p,
  open,
  readOnly,
  onDone,
}: {
  p: Presentation;
  open: DeckLayout;
  readOnly: boolean;
  onDone: () => void;
}) {
  const uses = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of p.sections.flatMap((x) => x.slides))
      if (s.layout) n.set(s.layout, (n.get(s.layout) ?? 0) + 1);
    return n;
  }, [p.sections]);
  const every = open.id === EVERY_LAYOUT;
  const add = () => {
    let id: string | undefined;
    change((q) => {
      const r = addLayout(q, open.id);
      id = r.slideId;
      return r.p;
    });
    if (id) selectSlide(id);
  };
  const remove = async () => {
    const n = uses.get(open.id) ?? 0;
    if (
      n &&
      !(await confirmDialog(
        'Delete this layout?',
        `${n === 1 ? 'One slide uses' : `${n} slides use`} it. They keep their words, and lose what only the layout shows.`,
        'Delete',
        true,
      ))
    )
      return;
    const layouts = p.meta.layouts ?? [];
    const at = layouts.findIndex((l) => l.id === open.id);
    selectSlide((layouts[at + 1] ?? layouts[at - 1])?.slide.id);
    change((q) => removeLayout(q, open.id));
  };
  return (
    <aside className="deck-layouts" aria-label="Layouts">
      <header>
        <strong>Layouts</strong>
        <button type="button" className="primary small" onClick={onDone}>
          Done
        </button>
      </header>
      <div className="deck-layouts-now">
        {every ? (
          <p className="muted small">
            What you put here is on every slide: a logo, a line, the slide number.
          </p>
        ) : (
          <>
            <input
              aria-label="Layout name"
              value={open.name}
              disabled={readOnly}
              maxLength={200}
              onChange={(e) =>
                change(
                  (q) => updateLayout(q, open.id, (l) => ({ ...l, name: e.target.value })),
                  'layout:name',
                )
              }
            />
            <label className="check">
              <input
                type="checkbox"
                checked={!open.plain}
                disabled={readOnly}
                onChange={(e) => {
                  const plain = !e.target.checked;
                  change((q) =>
                    updateLayout(q, open.id, ({ plain: _was, ...l }) => (plain ? { ...l, plain } : l)),
                  );
                }}
              />
              Show what is on every slide
            </label>
          </>
        )}
        {every && (
          <label className="check">
            <input
              type="checkbox"
              checked={hasNumbers(p)}
              disabled={readOnly}
              onChange={(e) => change((q) => setNumbers(q, e.target.checked))}
            />
            Slide numbers
          </label>
        )}
        <div className="row">
          <button type="button" className="small" disabled={readOnly} onClick={add}>
            {every ? 'New layout' : 'Copy layout'}
          </button>
          {!every && (
            <button type="button" className="small danger" disabled={readOnly} onClick={() => void remove()}>
              Delete layout
            </button>
          )}
        </div>
      </div>
      <div className="deck-layouts-list">
        {(p.meta.layouts ?? []).map((l) => (
          <button
            key={l.id}
            type="button"
            className={`layout-tile${l.id === open.id ? ' on' : ''}`}
            aria-current={l.id === open.id}
            onClick={() => selectSlide(l.slide.id)}
          >
            <LayoutPic p={p} l={l} />
            <span>{l.name}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

function LayoutPic({ p, l }: { p: Presentation; l: DeckLayout }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the layouts are drawn
  const slide = useMemo((): Slide => {
    const { art, at } = layoutArtOf(p, l);
    const own = l.slide.objects.map((o) =>
      o.type === 'text' && o.origin?.ph && !o.text ? { ...o, text: sample(o.origin.ph) } : o,
    );
    return { ...l.slide, objects: [...own.slice(0, at), ...art, ...own.slice(at)] };
  }, [p.meta.layouts, l]);
  return <SlidePic slide={slide} deck={p} />;
}

const sample = (ph: string): string =>
  ph === 'title' ? 'Title' : ph === 'subTitle' ? 'Subtitle' : ph === 'body:caption' ? 'Caption' : 'Words';
