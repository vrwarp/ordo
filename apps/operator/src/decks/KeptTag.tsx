import { keptLine } from '../lib/keptLine.ts';
import { useShowPage } from '../services/showPage.ts';
import { useLive } from '../state/live.ts';

const TONES = { ready: 'green', busy: 'blue', not: 'amber' };

/** On the card of a deck that is kept on this computer: whether it can be taken along (design/43). */
export function KeptTag({ id }: { id: string }) {
  const kept = useLive((s) => s.kept[id]);
  const connected = useLive((s) => s.hubConnected);
  const page = useShowPage((s) => s.state);
  if (!kept) return null;
  const l = keptLine(kept, page, connected);
  return (
    <span className={`tag ${TONES[l.tone]}`} title={l.text} data-kept={l.tone}>
      {l.tag}
    </span>
  );
}
