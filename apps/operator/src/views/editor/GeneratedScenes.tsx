import { fileUrl } from '@ordo/client';
import type { Media } from '@ordo/domain';
import { MOTION_SCENES, type MotionPreset, presetSpec } from '@ordo/renderer/motion/scenes.ts';
import { type ReactNode, useMemo, useState } from 'react';
import { THEME } from '../../lib/finder.ts';
import { findGenerated } from '../../lib/generated.ts';
import { type MixStart, NEW_MIX, upToDate } from '../../lib/mixer.ts';
import { hasTheme, type Theme } from '../../lib/themes.ts';
import { themesOf } from '../../lib/themeWords.ts';
import { tileHash } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import BackgroundFinder from './BackgroundFinder.tsx';
import GeneratedMixer from './GeneratedMixer.tsx';
import { paletteThumb, sceneThumb } from './generatedThumbs.ts';

const wordsOf = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** What somebody who types `q` looks for a background about: "river" is water. */
export const searchedTheme = (q: string): Theme | undefined => themesOf(q)[0];

/** The scenes that have every word of `q` in their name, family or description; for one word, also those about it. */
export function scenesFor(q: string): { scene: MotionPreset; at: number }[] {
  const want = wordsOf(q);
  const theme = want.length === 1 ? searchedTheme(q) : undefined;
  return MOTION_SCENES.map((scene, at) => ({ scene, at })).filter(({ scene }) => {
    const all = `${scene.name} ${scene.family} ${scene.about}`.toLowerCase();
    return want.every((w) => all.includes(w)) || (theme && hasTheme(presetSpec(scene), theme));
  });
}

/**
 * The mixes made here: the library's generated backgrounds that are not a scene of the list, by name. One that was
 * also used in today's light is listed once.
 */
export function ownMixes(media: readonly Media[], q: string): Media[] {
  const want = wordsOf(q);
  return media
    .filter((m) => m.generated && !m.generated.preset && m.state !== 'failed')
    .filter((m) => (findGenerated(media, upToDate(m.generated!)) ?? m) === m)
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
  const theme = searchedTheme(q);
  const examples = theme ? families.flatMap(([, list]) => list.map((s) => s.at)).slice(0, 3) : FINDER_THUMBS;

  return (
    <div className="col generated-scenes">
      {(!searching || theme) && (
        <button type="button" className="finder-open" onClick={() => setFinding(true)}>
          <span className="pics" aria-hidden="true">
            {examples.map((at) => (
              <span key={at} className="img" style={sceneThumb(at)} />
            ))}
          </span>
          <span>
            <b>Help me find one{theme && `: ${THEME[theme].name}`}</b>
            <span className="muted">
              Like a few pictures, skip the others, and the next ones come closer to what you like.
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
      {finding && <BackgroundFinder theme={theme} onPick={onPick} onClose={() => setFinding(false)} />}
    </div>
  );
}
