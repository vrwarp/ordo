import { ApiFailure } from '@ordo/client';
import { useLive } from '../state/live.ts';
import { toast } from '../state/toasts.ts';
import type { ClipIn, ClipOut } from '../workers/import.worker.ts';

/**
 * A video or sound added while the hub is away (design/42 step 10): nothing else makes it ready for the screens. It is tried
 * here; one that is larger than a screen is made smaller, but not while a service runs. One that this computer cannot play
 * is refused now, with the reason, and not found out on the screen.
 */
export async function clipHere(file: File, kind: 'video' | 'audio'): Promise<File> {
  const w = new Worker(new URL('../workers/import.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ordo-import',
  });
  try {
    const { clip } = await new Promise<ClipOut>((done, fail) => {
      w.onmessage = (ev: MessageEvent<ClipOut>) => done(ev.data);
      w.onerror = (e) => fail(new Error(e.message || 'This computer could not read it.'));
      const m: ClipIn = { t: 'clip', file, kind, convert: useLive.getState().state.mode !== 'live' };
      w.postMessage(m);
    });
    if (!clip.try.ok)
      throw new ApiFailure(
        415,
        'not_playable',
        `${clip.try.why}. The hub can convert it once it is back; for now, save it as an MP4.`,
      );
    if (clip.try.silent) toast(`${file.name}: this computer cannot play its sound.`, 'warn');
    if (!clip.file) return file;
    const base = file.name.replace(/\.[A-Za-z0-9]{1,8}$/, '') || file.name;
    return new File([clip.file], `${base}.${clip.file.type.split('/')[1]}`, { type: clip.file.type });
  } finally {
    w.terminate();
  }
}
