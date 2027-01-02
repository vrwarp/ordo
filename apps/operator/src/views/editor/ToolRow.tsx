import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';

/** Taller than this the tools are on more than one row (each is 32 px). */
const ONE_ROW_PX = 44;

/**
 * The part of Decks' toolbar that is about what is selected, always one row high: a bar that grew with the selection moved
 * the slide under the pointer, between the press that selects and the release. What does not fit is behind a button,
 * which shows all of it over the slide. `about`: another selection closes it.
 */
export function ToolRow({ about, children }: { about: string | undefined; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState(false);
  const [open, setOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again for other tools
  useLayoutEffect(() => {
    const el = flow.current;
    if (!el) return;
    const measure = () => setFolded(el.offsetHeight > ONE_ROW_PX);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [about]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another selection, other tools
  useEffect(() => setOpen(false), [about]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // A menu or a color picker of one of the tools is not in the row.
      if (!root.current?.contains(t) && !t?.closest('[role="dialog"], [role="menu"], .popover'))
        setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);
  const showing = open && folded;
  return (
    <div className={`gs-context spacer${showing ? ' open' : ''}`} ref={root}>
      <div
        className="gs-context-clip"
        // The keyboard reached a tool that is out of sight.
        onFocus={(e) => {
          const top = flow.current?.getBoundingClientRect().top ?? 0;
          if (e.target.getBoundingClientRect().top - top > ONE_ROW_PX - 12) setOpen(true);
        }}
        onScroll={(e) => {
          e.currentTarget.scrollTop = 0;
        }}
      >
        <div className="gs-context-flow" ref={flow}>
          {children}
        </div>
      </div>
      {folded && (
        <button
          type="button"
          className={`small ghost gs-more${showing ? ' on' : ''}`}
          aria-label="More tools"
          title="More tools"
          aria-expanded={showing}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="moreHorizontal" size={18} />
        </button>
      )}
    </div>
  );
}
