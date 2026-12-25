import { type ReactNode, useState } from 'react';

/** A titled part of a panel that opens and shuts; `initial` says how it starts, the user's own choice stays. */
export function Disclosure(props: { title: ReactNode; initial?: boolean; children: ReactNode }) {
  const [open] = useState(!!props.initial);
  return (
    <details className="ed-collapsible" open={open}>
      <summary>{props.title}</summary>
      {props.children}
    </details>
  );
}
