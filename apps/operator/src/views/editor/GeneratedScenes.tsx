import { fileUrl } from '@ordo/client';
import type { Media } from '@ordo/domain';
import { MOTION_SCENES, type MotionPreset, presetSpec } from '@ordo/renderer/motion/scenes.ts';
import { type ReactNode, useMemo, useState } from 'react';
import { type MixStart, NEW_MIX } from '../../lib/mixer.ts';
import { tileHash } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import BackgroundFinder from './BackgroundFinder.tsx';
import GeneratedMixer from './GeneratedMixer.tsx';
import { paletteThumb, sceneThumb } from './generatedThumbs.ts';

const wordsOf = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** The scenes that have every word of `q` in their name, family or description. */
export function scenesFor(q: string): { scene: MotionPreset; at: number }[] {
  const want = wordsOf(q);
  return MOTION_SCENES.map((scene, at) => ({ scene, at })).filter(({ scene }) => {
    const all = `${scene.name} ${scene.family} ${scene.about}`.toLowerCase();
    return want.every((w) => all.includes(w));
  });
}

/** The mixes made here: the library's generated backgrounds that are not a scene of the list, by name. */
export function ownMixes(media: readonly Media[], q: string): Media[] {
  const want = wordsOf(q);
  return media
    .filter((m) => m.generated && !m.generated.preset && m.state !== 'failed')
    .filter((m) => want.every((w) => m.name.toLowerCase().includes(w)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function Tile(props: { name: string; about?: string; style?: object; plus?: boolean; onOpen: () => void }) {
  return (
    <button type="button" className="thumb" title={props.about} onClick={props.onOpen}>
      <div className={`img${props.plus ? ' plus' : ''}`} style={props.style} aria-hidden="true" />
      <div className="cap">
        <span className="ellipsis">{props.name}</span>
      </div>
    </button>
  );
}

/** Three of the scenes for the way into the finder, unlike each other. */
const FINDER_THUMBS = [0, 9, 21];

const Family = (props: { name: string; children: ReactNode }) => (
  <section className="col" aria-label={props.name}>
    <h4>{props.name}</h4>
    <div className="generated-grid">{props.children}</div>
  </section>
);

/**
 * The picker's Generated tab (design/32): the finder, the venue's own mixes, then the scenes ordo can draw, by family.
 * Each opens in the mixer, where it moves and can be used as it is or changed first.
 */
export default function GeneratedScenes({ q, onPick }: { q: string; onPick: (m: Media) => void }) {
  const media = useLibrary((s) => s.data.media);
  const [start, setStart] = useState<MixStart>();
  const [finding, setFinding] = useState(false);
  const mine = useMemo(() => ownMixes(media, q), [media, q]);
  const families = useMemo(() => {
    const by = new Map<string, { scene: MotionPreset; at: number }[]>();
    for (const s of scenesFor(q)) by.set(s.scene.family, [...(by.get(s.scene.family) ?? []), s]);
    return [...by];
  }, [q]);
  const searching = wordsOf(q).length > 0;

  return (
    <div className="col generated-scenes">
      {!searching && (
        <button type="button" className="finder-open" onClick={() => setFinding(true)}>
          <span className="pics" aria-hidden="true">
            {FINDER_THUMBS.map((at) => (
              <span key={at} className="img" style={sceneThumb(at)} />
            ))}
          </span>
          <span>
            <b>Help me find one</b>
            <span className="muted">
              Say more or less to a few pictures, and the next ones come closer to what you like.
            </span>
          </span>
        </button>
      )}
      {(mine.length > 0 || !searching) && (
        <Family name="Your own">
          {!searching && (
            <Tile
              name="Make your own"
              about="Start with a quiet light and choose every part yourself"
              plus
              style={paletteThumb(NEW_MIX.colors)}
              onOpen={() => setStart({ from: 'new', name: '', spec: NEW_MIX })}
            />
          )}
          {mine.map((m) => {
            const h = tileHash(m);
            return (
              <Tile
                key={m.id}
                name={m.name}
                style={h ? { background: `#000 center / cover url(${fileUrl(h)})` } : undefined}
                onOpen={() => setStart({ from: 'mine', name: m.name, spec: m.generated! })}
              />
            );
          })}
        </Family>
      )}
      {families.map(([family, list]) => (
        <Family key={family} name={family}>
          {list.map(({ scene, at }) => (
            <Tile
              key={scene.name}
              name={scene.name}
              about={scene.about}
              style={sceneThumb(at)}
              onOpen={() => setStart({ from: 'scene', name: scene.name, spec: presetSpec(scene) })}
            />
          ))}
        </Family>
      ))}
      {!families.length && !mine.length && (
        <span className="muted">No generated background matches “{q}”.</span>
      )}
      {start && <GeneratedMixer start={start} onPick={onPick} onClose={() => setStart(undefined)} />}
      {finding && <BackgroundFinder onPick={onPick} onClose={() => setFinding(false)} />}
    </div>
  );
}
