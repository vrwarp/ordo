import { api, ApiFailure } from '@ordo/client';
import type { Presentation, Theme } from '@ordo/domain';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { editorOf } from '../../state/slideLocks.ts';
import {
  dropThemeOffer,
  type NotUpdated,
  offerTheme,
  setThemeOffer,
  useThemeOffers,
} from '../../state/themeOffers.ts';
import { errorText, toast, whyNot } from '../../state/toasts.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { closedNow, withTheme } from '../editor/editorStore.ts';
import { themeChangeCount } from '../editor/ops.ts';

export const nSongs = (n: number): string => (n === 1 ? '1 song' : `${n} songs`);

/** The songs that have `theme` and do not look like it yet, as the editor's Apply counts it. */
export const songsToUpdate = (presentations: readonly Presentation[], theme: Theme): Presentation[] =>
  presentations.filter((p) => p.kind === 'song' && p.themeId === theme.id && themeChangeCount(p, theme) > 0);

const isHubAway = (e: unknown): boolean =>
  !(e instanceof ApiFailure) || e.status === 401 || e.status < 400 || e.status >= 500;

/** Give one song the look of its theme, as Apply in the editor does, unless somebody is at work in it. */
async function updateSong(
  p: Presentation,
  theme: Theme,
): Promise<Omit<NotUpdated, 'id' | 'title'> | undefined> {
  if (closedNow(p.id)) return { why: 'view' };
  if (useUnsaved.getState().items[`pres:${p.id}`]) return { why: 'unsaved' };
  const next = withTheme(p, theme);
  if (!next) return { why: 'refused' };
  const other = await editorOf(p.id);
  if (other) return { why: 'editing', detail: other.name };
  try {
    upsertLocal(
      'presentations',
      await api<Presentation>(`/presentations/${encodeURIComponent(p.id)}`, { method: 'PUT', json: next }),
    );
    return undefined;
  } catch (e) {
    if (isHubAway(e)) return { why: 'hub', detail: whyNot(e) };
    const { status, code } = e as ApiFailure;
    if (status === 404 || (status === 409 && code !== 'stand_in_stale')) return { why: 'changed' };
    if (status === 403) return { why: 'view' };
    return { why: 'refused', detail: errorText(e) };
  }
}

/**
 * The person accepted: every song that uses the theme gets its look and is saved, one after the other, each with the
 * check for a newer version. What could not be updated is said, and can be tried again.
 */
export async function updateSongs(themeId: string): Promise<void> {
  const lib = () => useLibrary.getState().data;
  const theme = lib().themes.find((t) => t.id === themeId);
  if (!theme || useThemeOffers.getState()[themeId]?.busy) return;
  const ids = songsToUpdate(lib().presentations, theme).map((p) => p.id);
  const not: NotUpdated[] = [];
  let updated = 0;
  for (const [done, id] of ids.entries()) {
    setThemeOffer(themeId, { busy: { done, total: ids.length } });
    const p = lib().presentations.find((x) => x.id === id);
    // Deleted, or given another theme, since the person was asked.
    if (!p || p.themeId !== themeId) continue;
    const left = await updateSong(p, theme);
    if (!left) updated++;
    else not.push({ id, title: p.title, ...left });
    if (left?.why !== 'hub') continue;
    // The hub is away: the rest is not tried one by one.
    for (const other of ids.slice(done + 1))
      not.push({ id: other, title: lib().presentations.find((x) => x.id === other)?.title ?? '', ...left });
    break;
  }
  if (not.length) setThemeOffer(themeId, { result: { updated, not } });
  else dropThemeOffer(themeId);
  // The theme was saved again meanwhile: that look is offered as any other.
  const now = lib().themes.find((t) => t.id === themeId);
  if (!not.length && now && now.rev !== theme.rev) offerTheme(theme, now);
  const said = `${nSongs(updated)} updated to “${theme.name}”.`;
  if (not.length)
    toast(`${said} ${nSongs(not.length)} could not be: Library, Themes says why.`, 'warn', 8000);
  else toast(said, 'ok');
}
