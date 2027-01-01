import {
  dressing,
  EVERY_LAYOUT,
  type DeckLayout,
  type Presentation,
  PROMPT_MAX,
  type Slide,
} from '@ordo/domain';
import { useMemo, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { toast } from '../../state/toasts.ts';
import { SlidePic, ThemeSwitch } from './DeckTools.tsx';
import { change, selectObject, selectSlide, useEditor } from './editorStore.ts';
import {
  addLayout,
  addPlaceholder,
  BASIC,
  canFillIn,
  deckLayouts,
  hasNumbers,
  isPlaceholder,
  layoutGroupOf,
  layoutGroups,
  layoutLabel,
  nextLayout,
  removeLayout,
  setNumbers,
  setPlaceholder,
  setPrompt,
  updateLayout,
  withLayouts,
  withPrompts,
} from './ops/layouts.ts';
import { userLockOf } from './ops/userLock.ts';

/** Opens the deck's layouts on the canvas: at the open slide's, at one of its theme, else at "Every slide". */
export function editLayouts(at?: string): void {
  const { draft, slideId } = useEditor.getState();
  const slide = draft?.sections.flatMap((s) => s.slides).find((s) => s.id === slideId);
  const of = at ?? slide?.layout ?? (draft?.meta.themes?.length ? nextLayout(draft, slide) : undefined);
  change((q) => withLayouts(q, slide));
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
  const groups = useMemo(() => layoutGroups(p), [p]);
  // "Every slide" belongs to no theme: the layouts under it stay those seen last.
  const [last, setLast] = useState(() => layoutGroupOf(p, every ? undefined : open.slide));
  const now = every || !groups.length ? last : themeOf(p, open);
  if (now !== last) setLast(now);
  const group = groups.some((g) => g.id === now) ? now : (groups[0]?.id ?? BASIC);
  const shown = useMemo(() => {
    const ids = new Set(deckLayouts(p, group).map((l) => l.id));
    return (p.meta.layouts ?? []).filter((l) => l.id === EVERY_LAYOUT || ids.has(l.id));
  }, [p, group]);
  const pick = (id: string) => {
    setLast(id);
    const ids = new Set(deckLayouts(p, id).map((l) => l.id));
    const first = p.meta.layouts?.find((l) => ids.has(l.id));
    if (!every && first) selectSlide(first.slide.id);
  };
  const add = () => {
    let id: string | undefined;
    change((q) => {
      const r = addLayout(q, open.id, group);
      id = r.slideId;
      return r.p;
    });
    if (id) selectSlide(id);
    else toast('This deck has as many layouts as it can hold. Delete one first.', 'warn');
  };
  const remove = async () => {
    const n = uses.get(open.id) ?? 0;
    if (
      n &&
      !(await confirmDialog(
        'Delete this layout?',
        `${n === 1 ? 'One slide uses it. It keeps its text, but loses' : `${n} slides use it. They keep their text, but lose`} what only the layout shows.`,
        'Delete',
        true,
      ))
    )
      return;
    const layouts = shown;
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
            This is the slide master. What you put here is on every slide: a logo, a line, the slide number. A
            new background goes to the layouts and slides without a background of their own.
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
        {!every && <Placeholder open={open} readOnly={readOnly} />}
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
      <ThemeSwitch p={p} groups={groups} value={group} onPick={pick} />
      <div className="deck-layouts-list">
        {shown.map((l) => (
          <button
            key={l.id}
            type="button"
            className={`layout-tile${l.id === open.id ? ' on' : ''}`}
            aria-current={l.id === open.id}
            onClick={() => selectSlide(l.slide.id)}
          >
            <LayoutPic p={p} l={l} />
            <span>{layoutLabel(l)}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

/** What is filled in on each slide of the open layout: a new box for it, or the chosen text box and its prompt. */
function Placeholder({ open, readOnly }: { open: DeckLayout; readOnly: boolean }) {
  const id = useEditor((s) => (s.objectIds.length > 1 ? undefined : s.objectId));
  const o = open.slide.objects.find((x) => x.id === id);
  const box = canFillIn(o) ? o : undefined;
  const on = !!box && isPlaceholder(box);
  const off = readOnly || (!!box && userLockOf(box) === 'all');
  const add = () => {
    let made: string | undefined;
    change((q) => {
      const r = addPlaceholder(q, open.id);
      made = r.id;
      return r.p;
    });
    if (made) selectObject(made);
  };
  return (
    <div className="deck-layouts-box">
      <button
        type="button"
        className="small"
        disabled={readOnly}
        onClick={add}
        title="A text box that is filled in on each slide. Other text stays the same on all of them."
      >
        Add placeholder
      </button>
      {box && (
        <label className="check">
          <input
            type="checkbox"
            checked={on}
            disabled={off}
            onChange={(e) => {
              const want = e.target.checked;
              change((q) => setPlaceholder(q, open.id, box.id, want));
            }}
          />
          Placeholder to fill in on each slide
        </label>
      )}
      {on && (
        <label className="field">
          <span>Prompt</span>
          <textarea
            rows={2}
            maxLength={PROMPT_MAX}
            placeholder="Double-click to add words"
            title="Shown in the empty box while editing, never on a screen"
            value={box.text || (box.prompt ?? '')}
            disabled={off}
            onChange={(e) => {
              const words = e.target.value;
              change((q) => setPrompt(q, open.id, box.id, words), `prompt:${box.id}`);
            }}
          />
        </label>
      )}
    </div>
  );
}

const themeOf = (p: Presentation, l: DeckLayout) =>
  p.meta.themes?.some((t) => t.id === l.theme) ? l.theme! : BASIC;

function LayoutPic({ p, l }: { p: Presentation; l: DeckLayout }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the layouts are drawn
  const slide = useMemo((): Slide => {
    const { art, at } = layoutArtOf(p, l);
    if (p.meta.themes?.length)
      return withPrompts({
        ...l.slide,
        objects: [...l.slide.objects.slice(0, at), ...art, ...l.slide.objects.slice(at)],
      });
    const own = l.slide.objects.map((o) =>
      o.type === 'text' && o.origin?.ph && !o.text ? { ...o, text: o.prompt ?? sample(o.origin.ph) } : o,
    );
    return { ...l.slide, objects: [...own.slice(0, at), ...art, ...own.slice(at)] };
  }, [p.meta.layouts, p.meta.themes, l]);
  return <SlidePic slide={slide} deck={p} />;
}

const sample = (ph: string): string =>
  ph === 'title' ? 'Title' : ph === 'subTitle' ? 'Subtitle' : ph === 'body:caption' ? 'Caption' : 'Words';
