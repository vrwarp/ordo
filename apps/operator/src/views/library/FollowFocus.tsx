import { Component, createRef, type ReactNode } from 'react';

type Focused = { el: Element; family?: string };

/** What a row of one family carries (its `fontKey`), in whichever section of the Fonts page it is. */
export const familyRow = (key: string) => ({ 'data-font-family': key });

/**
 * Keeps the keyboard's place on the Fonts page. A family changes its section when its match is used, undone or replaced
 * by the real font, and the button that was pressed goes with the old row: the focus then moves to the family's new
 * row, or to the first row when the family (or 'Use all') is gone. Focus outside the removed row is never touched.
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
    (own ?? rows.map(button).find((b) => b))?.focus();
  }

  override render(): ReactNode {
    return <div ref={this.root}>{this.props.children}</div>;
  }
}
