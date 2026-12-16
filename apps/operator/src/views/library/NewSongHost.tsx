import { createElement, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { PageError } from '../../components/ErrorBoundary.tsx';
import { retryPage } from '../../components/PageHost.tsx';
import { type Chunk, type ChunkState, loadIfEnabled, PAGES, useChunk } from '../../pages.ts';
import type { NewSongDialog } from './NewSongDialog.tsx';

/**
 * The New song dialog from the page registry (pages.ts newSong; B2 Q99.a: it left the first load). A regular
 * device preloads it at startup, so it opens at once as before; a phone on the regular layout fetches it on the
 * first click (the button shows aria-busy meanwhile: a modal overlay, so nothing in the page moves). A failed
 * fetch shows the page's error in a dialog with Try again (retryPage: never reloads while a service runs from
 * this window), never a silent close.
 */
type Props = Parameters<typeof NewSongDialog>[0];
export type NewSongChunk = Chunk<typeof NewSongDialog>;

/** What the host shows for the chunk's state: the dialog once loaded, the error once failed, nothing meanwhile. */
export function newSongView(s: ChunkState<unknown>): 'dialog' | 'error' | 'loading' {
  if (s.status === 'loaded' && s.value) return 'dialog';
  if (s.status === 'failed') return 'error';
  return 'loading';
}

/** Start the dialog's load if it has not started (the button's hover, focus and click). */
export function warmNewSong(c: Chunk<unknown> = PAGES.newSong as Chunk<unknown>): void {
  loadIfEnabled(c, true);
}

export function NewSongHost({ chunk = PAGES.newSong, ...props }: Props & { chunk?: NewSongChunk }) {
  const s = useChunk(chunk);
  const [held, setHeld] = useState(false);
  const view = newSongView(s);
  if (view === 'dialog' && s.value) return createElement(s.value, props);
  if (view === 'error')
    return (
      <Dialog title="New song" onClose={props.onClose}>
        <PageError
          route="newSong"
          held={held}
          retry={() => void retryPage(chunk as Chunk<unknown>).then(setHeld)}
        />
      </Dialog>
    );
  return null;
}
