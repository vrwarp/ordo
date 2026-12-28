import { formatDuration } from '@ordo/domain';
import { musicNow } from '@ordo/live-state';
import { Icon } from '../../components/Icons.tsx';
import { useHubNow } from '../../hooks.ts';
import { mediaTimes } from '../../lib/mediaTimes.ts';
import { controller } from '../../services/controller.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import type { OperatorPlaylist } from './useOperatorPlaylist.ts';

/** The music of the loop that is on (design/41): the song, its time left, what comes next, and the two buttons for it. */
export function MusicStrip({ op }: { op: OperatorPlaylist }) {
  const music = useLive((s) => !!musicNow(s.state));
  return music ? <Strip op={op} /> : null;
}

function Strip({ op }: { op: OperatorPlaylist }) {
  const now = useHubNow(250);
  const s = useLive((x) => x.state);
  const health = useLive((x) => x.health);
  const outputs = useLibrary((x) => x.data.settings.outputs);
  const music = musicNow(s);
  if (!music) return null;
  const name = (id: string) => op.media(id)?.name ?? 'A song';
  const master = outputs.find((o) => o.audioMaster)?.id;
  // A video with sound has the media times to itself.
  const alone = { ...s, layers: { ...s.layers, media: { ...s.layers.media, content: null } } };
  const t = mediaTimes(
    alone,
    now,
    op.media(music.mediaId)?.durationMs,
    s.layers.media.content ? undefined : master ? health[master] : undefined,
  );
  return (
    <section className="music-strip" aria-label="Music">
      <Icon name="music" size={14} />
      {music.list && <span className="muted small ellipsis">{music.list}</span>}
      <strong className="ellipsis" data-music-song>
        {music.faded ? 'Music is off' : name(music.mediaId)}
      </strong>
      {!music.faded && t?.dur !== undefined && (
        <span className="console-time" data-music-left title="Time left of this song">
          -{formatDuration(t.dur - t.pos)}
        </span>
      )}
      {music.waits && <span className="tag amber">waits for the video</span>}
      {!music.faded && music.next && (
        <span className="muted small ellipsis" data-music-next>
          Next: {name(music.next)}
        </span>
      )}
      <span className="spacer" />
      {music.faded ? (
        <button type="button" className="small" onClick={() => controller()?.music('play')}>
          <Icon name="play" size={12} />
          Play music
        </button>
      ) : (
        <>
          {music.next && (
            <button type="button" className="small" onClick={() => controller()?.music('next')}>
              <Icon name="skip" size={12} />
              Next song
            </button>
          )}
          <button type="button" className="small" onClick={() => controller()?.clear('audio')}>
            <Icon name="volumeMute" size={12} />
            Fade out music
          </button>
        </>
      )}
    </section>
  );
}
