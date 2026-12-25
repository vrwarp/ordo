import type { GeneratedSpec, Media } from '@ordo/domain';
import type { Settings } from '@ordo/protocol';

/**
 * What the operator's pages say about generated backgrounds (design/32), without the drawing or the scene list:
 * both load with the picker's Generated tab only.
 */

/** What a volunteer reads on a generated background: whether the screens move it. Undefined for other media. */
export function movesNote(
  m: Pick<Media, 'generated'> | undefined,
  motion: Settings['motion'],
): string | undefined {
  if (!m?.generated) return undefined;
  if (!motion?.enabled || !motion.moving)
    return 'Generated background: the screens show it as a still (Settings → General).';
  return 'Generated background: the screens move it as its slide is shown. Previews show its still.';
}

/** The two recipes make the same picture: every option equal, whatever the order they are written in. */
export function sameRecipe(a: GeneratedSpec, b: GeneratedSpec): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof GeneratedSpec>;
  for (const k of keys) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  return true;
}

/** The library's item of this very recipe, so choosing a scene again uses it again instead of uploading another. */
export function findGenerated(media: readonly Media[], spec: GeneratedSpec): Media | undefined {
  return media.find((m) => m.generated && m.state !== 'failed' && sameRecipe(m.generated, spec));
}
