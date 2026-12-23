import {
  Component,
  type ComponentProps,
  createRef,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';

type Focused = { el: Element; family?: string };

/** What a row of one family carries (its `fontKey`), in whichever section of the Fonts page it is. */
export const familyRow = (key: string) => ({ 'data-font-family': key });

/**
 * Keeps the keyboard's place on the Fonts page. A family changes its section when its match is used, undone or replaced
 * by the real font, and the button that was pressed goes with the old row: the focus then moves to the family's new
 * row, or to the list itself when the family is gone or the button had none ('Use all'). Never to another family's
 * button, which the next Enter would press. Focus outside the removed row is never touched.
 * A class for `getSnapshotBeforeUpdate`: only there can the element about to be removed still be asked.
 */
export class FollowFocus extends Component<{ children: ReactNode }> {
  private readonly root = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate(): Focused | null {
    const el = document.activeElement;
    if (!el || !this.root.current?.contains(el)) return null;
    return { el, family: el.closest<HTMLElement>('[data-font-family]')?.dataset.fontFamily };
  }

  override componentDidUpdate(_props: unknown, _state: unknown, was: Focused | null): void {
    if (!was || was.el.isConnected) return;
    const rows = [...(this.root.current?.querySelectorAll<HTMLElement>('[data-font-family]') ?? [])];
    const button = (row?: HTMLElement) =>
      row?.matches('button') ? row : row?.querySelector<HTMLElement>('button');
    const own = button(rows.find((r) => r.dataset.fontFamily === was.family));
    if (own) own.focus();
    else this.root.current?.focus({ preventScroll: true });
  }

  override render(): ReactNode {
    return (
      <div ref={this.root} tabIndex={-1} role="group" aria-label="Fonts">
        {this.props.children}
      </div>
    );
  }
}

const nothingFocused = () => !document.activeElement || document.activeElement === document.body;

/**
 * Keeps the keyboard's place in a list of missing fonts on an import's card or report, where a button goes once its
 * work is done ('Download', 'Use all'): the focus moves to the family's row (`li`, `tabIndex={-1}`), which says how it
 * ended, or to the list when the button had no row. Never to another button, which the next Enter would press. Each row
 * draws itself again on its own, so the page itself is watched and not this component's updates. A list that goes away
 * whole gives the focus to what holds it, when that takes it.
 */
export function KeepFocus(props: ComponentProps<'div'>) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<{ el: Element; row: HTMLElement | null } | null>(null);
  useEffect(() => {
    const list = root.current;
    if (!list) return;
    const watch = new MutationObserver(() => {
      const was = last.current;
      if (!was || was.el.isConnected) return;
      last.current = null;
      if (nothingFocused()) (was.row?.isConnected ? was.row : list).focus({ preventScroll: true });
    });
    watch.observe(list, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    const holder = root.current?.parentElement?.closest<HTMLElement>('[tabindex]');
    return () => {
      if (!last.current || !holder) return;
      // The list is still in the page here.
      queueMicrotask(() => {
        if (holder.isConnected && nothingFocused()) holder.focus({ preventScroll: true });
      });
    };
  }, []);
  return (
    <div
      {...props}
      ref={root}
      tabIndex={-1}
      onFocus={(e) => {
        last.current = { el: e.target, row: e.target.closest('li') };
      }}
      onBlur={(e) => {
        // The window losing the focus leaves the element its place.
        if (document.activeElement !== e.target) last.current = null;
      }}
    />
  );
}
