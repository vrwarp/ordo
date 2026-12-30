/** Themes. */
import { DEFAULT_THEME, newId, type Theme, Theme as ThemeSchema } from '@ordo/domain';
import { fail, json, noContent, nowIso, save, type LibraryAsk, type Res, upsert } from './env.ts';

/** Themes. */
export async function answerThemes({ m, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (seg[0] === 'themes') {
    if (m === 'GET' && !seg[1]) return json(l.themes.length ? l.themes : [DEFAULT_THEME]);
    if (m === 'GET' && seg[2] === 'revisions') {
      const theme = l.themes.find((x) => x.id === seg[1]) ?? DEFAULT_THEME;
      if (seg[3]) return json(theme);
      return json([
        {
          rev: theme.rev ?? 1,
          savedAt: (theme as { updatedAt?: string }).updatedAt ?? nowIso(),
          savedBy: 'operator',
          title: theme.name,
        },
      ]);
    }
    if (m === 'POST' && seg[2] === 'restore') {
      const theme = l.themes.find((x) => x.id === seg[1]) ?? DEFAULT_THEME;
      const restored = { ...theme, rev: (theme.rev ?? 1) + 1, updatedAt: nowIso() };
      await save({ ...l, themes: upsert(l.themes, restored) });
      return json(restored);
    }
    if (m === 'GET') return json(l.themes.find((x) => x.id === seg[1]) ?? DEFAULT_THEME);
    if (m === 'POST' || m === 'PUT') {
      const body = (await req.json()) as Theme;
      const prev = l.themes.find((x) => x.id === (seg[1] ?? body.id));
      const t = ThemeSchema.parse({
        ...body,
        id: seg[1] ?? body.id ?? newId(),
        rev: m === 'POST' ? 1 : (prev?.rev ?? 0) + 1,
        updatedAt: nowIso(),
      });
      if (m === 'POST' && l.themes.some((x) => x.id === t.id))
        return fail(409, 'conflict', 'This theme already exists');
      await save({ ...l, themes: upsert(l.themes, t) });
      return json(t, m === 'POST' ? 201 : 200);
    }
    if (m === 'DELETE' && seg[1]) {
      if (seg[1] === DEFAULT_THEME.id) return fail(409, 'conflict', 'The default theme cannot be deleted');
      if (!l.themes.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such theme');
      await save({ ...l, themes: l.themes.filter((x) => x.id !== seg[1]) });
      return noContent();
    }
  }
  return undefined;
}
