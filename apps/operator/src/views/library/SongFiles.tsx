import type { MusicPlaylist } from '@ordo/domain';
import { isShared } from '../../lib/access.ts';
import { mediaAccept } from '../../lib/mediaKinds.ts';
import { useLibrary } from '../../state/library.ts';
import { awaitedFiles, changeMusic, fillSongs } from '../../state/music.ts';
import { toast } from '../../state/toasts.ts';
import { DropZone, uploadFiles } from './mediaShared.tsx';

const SHOWN = 12;

/**
 * The songs of an import that wait for their file (design/41 §6), and where to drop the files. They are told apart by
 * their names, so all of them can be dropped at once.
 */
export function SongFiles({ lists }: { lists: readonly MusicPlaylist[] }) {
  const lib = useLibrary((s) => s.data);
  const files = awaitedFiles(lists);
  if (!files.length) return null;
  const here = lib.media.filter((m) => m.state !== 'failed' && isShared(lib, m.id));
  const found = files.length - awaitedFiles(fillSongs([...lists], here)).length;
  const songs = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;
  return (
    <div className="banner col" style={{ gap: 8, alignItems: 'stretch' }} data-song-files>
      <span>
        {files.length === 1 ? '1 song waits' : `${files.length} songs wait`} for{' '}
        {files.length === 1 ? 'its' : 'their'} sound {files.length === 1 ? 'file' : 'files'}. Until then the
        others play.
      </span>
      <ul className="small" style={{ margin: 0, paddingInlineStart: 18 }}>
        {files.slice(0, SHOWN).map((f) => (
          <li key={f}>{f}</li>
        ))}
        {files.length > SHOWN && <li>and {files.length - SHOWN} more</li>}
      </ul>
      {found > 0 && (
        <button
          type="button"
          className="small"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => void changeMusic((all) => fillSongs(all, here))}
        >
          Use {songs(found)} from Media
        </button>
      )}
      <DropZone
        accept={mediaAccept(['audio'])}
        label="Drop these files here, or click to choose"
        touchLabel="Choose these files"
        onFiles={(picked) =>
          void uploadFiles(picked).then((added) => {
            const before = files.length;
            void changeMusic((all) => fillSongs(all, added));
            const left = awaitedFiles(fillSongs([...lists], added)).length;
            if (left === before && added.length)
              toast('None of these files has the name of a missing song. They are in Media now.', 'warn');
          })
        }
      />
    </div>
  );
}
