import { fileUrl } from '@ordo/client';
import type { Media } from '@ordo/domain';
import { useEffect, useRef, useState } from 'react';
import { previewPlayer } from '../../services/previewPlayer.ts';
import { useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** A sound on the preview speakers, one at a time: it ends by itself, when asked again, or when the page is left. */
export function useListen(): {
  playing: string | undefined;
  listen: (m: Media) => Promise<void>;
  stop: () => void;
} {
  const audio = useLibrary((s) => s.data.settings.audio);
  const [playing, setPlaying] = useState<string>();
  const stopListening = useRef<() => void>(undefined);
  useEffect(() => () => stopListening.current?.(), []);
  const listen = async (m: Media) => {
    const again = playing === m.id;
    stopListening.current?.();
    if (again) return;
    try {
      const p = await previewPlayer(audio);
      const stop = () => {
        if (stopListening.current !== stop) return;
        stopListening.current = undefined;
        p.onChange = undefined;
        p.stop();
        setPlaying(undefined);
      };
      stopListening.current = stop;
      await p.play(fileUrl((m.delivery ?? m.original).hash), m.audio?.gainDb ?? 0);
      if (stopListening.current !== stop) return;
      setPlaying(m.id);
      p.onChange = (on) => !on && stop();
    } catch (e) {
      stopListening.current?.();
      toast(`Could not play ${m.name}: ${errorText(e)}`, 'error');
    }
  };
  return { playing, listen, stop: () => stopListening.current?.() };
}
