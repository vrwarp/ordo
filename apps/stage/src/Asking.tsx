import type { StageHost } from './host.ts';

/** A page the booth has never met: its person decides, and the number says that both mean the same page. */
export function Asking({ host }: { host: StageHost }) {
  const { asking, refused } = host.follow;
  if (asking)
    return (
      <p role="status" className="connect-asking" data-asking={asking}>
        Press “Let it follow” on the booth’s computer, if it shows the same number:
        <b>{asking}</b>
      </p>
    );
  return refused ? <p role="alert">The booth’s computer did not let this iPad in.</p> : null;
}
