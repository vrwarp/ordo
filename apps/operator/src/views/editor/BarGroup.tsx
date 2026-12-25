import type { ReactNode } from 'react';

/**
 * Buttons of the floating bar (FloatingContextBar.tsx) that belong together: a line stands between two groups, and a
 * bar too long for its pane goes on in a second row by whole groups.
 */
export function BarGroup({ children }: { children: ReactNode }) {
  return <div className="ed-fbar-group">{children}</div>;
}
