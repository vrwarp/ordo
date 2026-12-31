import { isHiddenCue, isSkippedCue } from './cues.ts';
import type { Cue } from './live.ts';
import type { Media, PlaylistItem } from './schemas.ts';
import { actionsOf, headerIndexOf } from './triggers.ts';

/** The background on the screens, and the cue that was shown last. */
type Shown = { id?: string; cue?: Cue };

/** What is behind cue `c` after a GO to it: the background layer as the reducer leaves it (live-state goTo.ts). */
function behind(c: Cue, was: Shown, media: (id: string) => Media | undefined): string | undefined {
  // A drawn countdown (design/38) belongs to the item it is on.
  const running = was.id && media(was.id)?.countdown ? undefined : was.id;
  switch (c.kind) {
    case 'slide': {
      const entering = was.cue?.itemId !== c.itemId || was.cue.entryId !== c.entryId;
      if (c.clearBackground || (c.clearOnEntry && entering)) return undefined;
      return c.backgroundMediaId ?? running;
    }
    case 'media':
      return c.mediaKind === 'audio' ? was.id : running;
    case 'timer':
      return c.backgroundMediaId ?? was.id;
    case 'trigger':
      return was.id;
  }
}

/** Whether what begins with cue `c`, its section or its item, clears the background that ran before (design/47). */
function cleared(items: readonly PlaylistItem[], was: Cue | undefined, c: Cue): boolean {
  if (was?.itemIndex === c.itemIndex) return false;
  const clears = (it: PlaylistItem | undefined) =>
    actionsOf(it).some((a) => a.do === 'clear' && (a.what === 'background' || a.what === 'all'));
  const here = headerIndexOf(items, c.itemIndex);
  const before = was ? headerIndexOf(items, was.itemIndex) : -1;
  return clears(items[c.itemIndex]) || (here !== before && clears(items[here]));
}

/**
 * The background media behind each cue when the playlist is played in order, for previews: a slide without one of its own
 * shows what ran before it, when its item keeps that. A hidden slide or a skipped item shows what a jump to it from there
 * would, and leaves nothing for what comes after it. One pass; the result is in the order of `cues`.
 */
export function runningBackgrounds(
  cues: readonly Cue[],
  media: (id: string) => Media | undefined,
  items: readonly PlaylistItem[],
): (string | undefined)[] {
  let shown: Shown = {};
  /** Within a skipped item: what its own slides leave. */
  let aside: Shown | undefined;
  return cues.map((c, i) => {
    if (!isSkippedCue(c)) aside = undefined;
    else if (!aside || cues[i - 1]?.itemId !== c.itemId) aside = shown;
    let was = aside ?? shown;
    if (cleared(items, was.cue, c)) was = { cue: was.cue };
    const id = behind(c, was, media);
    if (isHiddenCue(c)) return id;
    if (aside) aside = { id, cue: c };
    else shown = { id, cue: c };
    return id;
  });
}
