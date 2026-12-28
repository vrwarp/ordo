import type { PeerState } from '@ordo/client/peerLink.ts';
import { create } from 'zustand';
import { useLibrary } from './library.ts';

/** The iPads that follow this computer without the hub, as services/ipads.ts sees them. */
export type Ipad = {
  device: string;
  /** Its stage output in Settings, whose name it goes by. */
  outputId: string;
  lectern?: boolean;
  key: string;
};
export type SeenIpad = Omit<Ipad, 'key'>;

type IpadStore = {
  known: Record<string, Ipad>;
  /** Stage pages the hub sees now that do not follow this computer. */
  strangers: Record<string, SeenIpad>;
  state: Record<string, PeerState>;
  /** What an iPad's camera is to read, while the code is shown. */
  code?: string;
  codeError?: string;
  /** An iPad with no key that was introduced by code: may it follow? `number` is on its screen too. */
  asking?: SeenIpad & { number: string };
  /** The last iPad that was introduced by such a code. */
  met?: string;
};
export const useIpads = create<IpadStore>(() => ({ known: {}, strangers: {}, state: {} }));

export const ipadName = (i: SeenIpad): string => {
  const name = useLibrary.getState().data.settings.outputs.find((o) => o.id === i.outputId)?.name;
  return `${name ?? 'Stage screen'}${i.lectern ? ' (lectern)' : ''}`;
};
