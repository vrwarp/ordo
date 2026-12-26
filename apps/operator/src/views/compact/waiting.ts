import { useEffect } from 'react';
import { askDrafts, useDeckDrafts } from '../../state/deckDrafts.ts';
import { useUnsaved } from '../../state/unsaved.ts';

/** Whether this person has changes to a presentation that are not in it yet: on the hub, or on this phone. */
export function useWaiting(): (id: string) => boolean {
  const rows = useDeckDrafts((s) => s.rows);
  const here = useUnsaved((s) => s.items);
  useEffect(() => void askDrafts(), []);
  return (id) => !!rows?.[id] || !!here[`pres:${id}`];
}
