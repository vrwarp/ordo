/** Settings and screens. */
import { adjustedPlaylist, fixedTexts, LiveFixes, mergeById, newId, type Output } from '@ordo/domain';
import { SETTINGS_BODY, type Settings, type SettingsKey } from '@ordo/protocol';
import { fail, json, newToken, nowIso, save, type Lib, type LibraryAsk, type Res } from './env.ts';

function outputByToken(l: Lib, token: string | null) {
  return l.settings.outputs.find((o) => o.token && o.token === token);
}

/** What an output or stage window asks for first. */
export async function answerOutput({ path, req, url, l }: LibraryAsk): Promise<Res | undefined> {
  if (path === '/output/config') {
    const token = req.headers.get('x-ordo-token') ?? url.searchParams.get('token');
    const out = outputByToken(l, token);
    if (!out) return fail(401, 'unauthorized', 'Unknown output token');
    const { token: _t, ...output } = out;
    const logo = l.settings.general.logoMediaId
      ? l.media.find((x) => x.id === l.settings.general.logoMediaId)
      : undefined;
    return json({
      output,
      looks: l.settings.looks,
      audio: l.settings.audio,
      general: l.settings.general,
      logo,
      motion: l.settings.motion,
      fonts: l.fonts,
    });
  }
  return undefined;
}

/** Settings, screens, and what was changed in a service that ended. */
export async function answerSettings({ m, path, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (seg[0] === 'settings') {
    // One visitor and nobody else: nothing to go back to that somebody else changed.
    if (seg[2] === 'revisions') return json([]);
    if (m === 'GET') return json(seg[1] ? l.settings[seg[1] as keyof Settings] : l.settings);
    if ((m === 'PUT' || m === 'PATCH') && seg[1]) {
      const key = seg[1] as SettingsKey;
      const schema = Object.hasOwn(SETTINGS_BODY, key) ? SETTINGS_BODY[key] : undefined;
      if (!schema) return fail(404, 'not_found', `Unknown setting ${key}`);
      const body = (await req.json()) as { base: unknown; value: unknown };
      let value = (
        m === 'PUT'
          ? schema.parse(body)
          : mergeById<unknown>(schema.parse(body.base), schema.parse(body.value), l.settings[key])
      ) as Settings[SettingsKey];
      if (key === 'outputs') {
        // Tokens are only changed by rotation; new outputs get a fresh one (as the hub does).
        const cur = new Map(l.settings.outputs.map((o) => [o.id, o]));
        value = (value as Output[]).map((o) => ({
          ...o,
          id: o.id || newId(),
          token: cur.get(o.id)?.token ?? newToken(),
        }));
        const ids = new Set<string>();
        for (const o of value as Output[]) {
          if (ids.has(o.id))
            return fail(400, 'bad_request', `Two screens in the list are the same one (${o.name})`);
          ids.add(o.id);
        }
      }
      await save({ ...l, settings: { ...l.settings, [key]: value } });
      return json(value);
    }
  }
  // What was changed in a service that ended (the hub's livefixes.ts). Nobody else saves here, so what the library holds
  // is what the service went live with.
  if (path === '/service-fixes' && m === 'POST') {
    const fixes = LiveFixes.parse(await req.json());
    const updatedAt = nowIso();
    const presentations = l.presentations.map((p) => {
      const d = fixes.decks.find((x) => x.id === p.id);
      const sections = d && fixedTexts(p, d.texts, p).sections;
      return sections ? { ...p, updatedAt, sections, rev: p.rev + 1 } : p;
    });
    const playlists = l.playlists.map((p) => {
      const adjusted = fixes.playlist?.id === p.id && adjustedPlaylist(p, fixes.playlist.items, p);
      return adjusted ? { ...adjusted, updatedAt, rev: p.rev + 1 } : p;
    });
    await save({ ...l, presentations, playlists });
    return json({ left: [] });
  }
  if (seg[0] === 'outputs' && seg[2] === 'token') {
    const o = l.settings.outputs.find((x) => x.id === seg[1]);
    if (!o) return fail(404, 'not_found', 'No such output');
    return json(o);
  }
  return undefined;
}
