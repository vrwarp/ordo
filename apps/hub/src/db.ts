import { SERVICES_SQL } from './servicessql.ts';
import Database from 'better-sqlite3';

export type DB = Database.Database;

/**
 * What an item granted before a change that the open apps have not been told of yet (`AccessStore.remember`); `person`: whose
 * teams changed. Written with the change, empty again once it is told (`Library.emit`): a process that ends in between
 * tells it at its next start (`Library.tellUntold`), or a page that lost a deck would go on showing it.
 */
export const ACCESS_UNTOLD_SQL = `CREATE TABLE IF NOT EXISTS access_untold (
  kind TEXT NOT NULL, id TEXT NOT NULL, was TEXT NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID;
`;

/**
 * Numbered migrations. Each is idempotent (IF NOT EXISTS everywhere) so re-running one after a crash
 * mid-migration is safe. `PRAGMA user_version` records the last applied number.
 */
export const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'library',
    sql: `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS presentations (
  id TEXT PRIMARY KEY, rev INTEGER NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL,
  folder_id TEXT, archived INTEGER NOT NULL DEFAULT 0, json TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS presentations_title ON presentations(title);
CREATE TABLE IF NOT EXISTS presentation_revisions (
  presentation_id TEXT NOT NULL, rev INTEGER NOT NULL, json TEXT NOT NULL,
  saved_by TEXT, saved_at TEXT NOT NULL, PRIMARY KEY (presentation_id, rev));
CREATE TABLE IF NOT EXISTS playlists (
  id TEXT PRIMARY KEY, rev INTEGER NOT NULL, name TEXT NOT NULL, json TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY, rev INTEGER NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL,
  json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files (
  hash TEXT PRIMARY KEY, bytes INTEGER NOT NULL, mime TEXT NOT NULL, path TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fonts (
  id TEXT PRIMARY KEY, family TEXT NOT NULL, weight INTEGER NOT NULL, style TEXT NOT NULL,
  json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS fonts_family ON fonts(family);
CREATE TABLE IF NOT EXISTS themes (
  id TEXT PRIMARY KEY, rev INTEGER NOT NULL, json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY, rev INTEGER NOT NULL, json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, rev INTEGER NOT NULL, json TEXT NOT NULL, updated_at TEXT NOT NULL);
`,
  },
  {
    version: 2,
    name: 'auth',
    sql: `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, role TEXT NOT NULL, ua_hash TEXT NOT NULL, remembered INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, ua_hash TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS auth_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS auth_attempts_ip_at ON auth_attempts(ip, at);
CREATE INDEX IF NOT EXISTS auth_attempts_at ON auth_attempts(at);
`,
  },
  {
    version: 3,
    name: 'jobs-live',
    sql: `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, class TEXT NOT NULL, state TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0,
  payload TEXT NOT NULL, log TEXT NOT NULL DEFAULT '[]', result TEXT, error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS jobs_state ON jobs(state, created_at);
CREATE TABLE IF NOT EXISTS live_journal (
  seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, cmd_id TEXT, kind TEXT NOT NULL DEFAULT 'event', event_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS live_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL, json TEXT NOT NULL, saved_at INTEGER NOT NULL);
`,
  },
  {
    version: 4,
    name: 'uploads',
    sql: `
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER, offset INTEGER NOT NULL DEFAULT 0,
  fields TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
`,
  },
  {
    version: 5,
    name: 'library-changes',
    // One row per library change at the library seq it was emitted with, so GET /library/snapshot?since=
    // can answer with deltas. Pruned to the last LIBRARY_CHANGES_KEEP seqs.
    sql: `
CREATE TABLE IF NOT EXISTS library_changes (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS library_changes_seq ON library_changes(seq);
`,
  },
  {
    version: 6,
    name: 'live-snapshot-history',
    // The two snapshots before the current one (design/25): a snapshot that fails validation on restore
    // falls back to the newest good one of these.
    sql: `
CREATE TABLE IF NOT EXISTS live_snapshot_prev (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER NOT NULL, json TEXT NOT NULL, saved_at INTEGER NOT NULL);
`,
  },
  {
    version: 7,
    name: 'job-attempts',
    // How many times a job was started. A job that was running when its process died is re-queued with
    // the count kept, and fails for good after MAX_JOB_ATTEMPTS instead of crashing the process in a loop.
    // (A side table rather than a column, so every migration stays idempotent.)
    sql: `
CREATE TABLE IF NOT EXISTS job_attempts (job_id TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0);
`,
  },
  {
    version: 8,
    name: 'media-hashes',
    // The SHA-256 media hash index (design/27 §4; apps/hub/src/pptx/mediaParts.ts): imports find media with
    // the same content without scanning every media row. 'content' rows hold each item's original file hash,
    // kept by the triggers whichever code path writes `media` and backfilled here for existing libraries;
    // 'source' rows the hash of the deck part a prepared picture was made from. JSON is read only after
    // json_valid (a malformed row is skipped, never an error inside a trigger).
    sql: `
CREATE TABLE IF NOT EXISTS media_hashes (
  hash TEXT NOT NULL, role TEXT NOT NULL, media_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (hash, role, media_id));
CREATE INDEX IF NOT EXISTS media_hashes_media ON media_hashes(media_id);
INSERT OR IGNORE INTO media_hashes (hash, role, media_id, created_at)
  SELECT h, 'content', id, created_at FROM (
    SELECT id, created_at, CASE WHEN json_valid(json) THEN json_extract(json, '$.original.hash') END AS h
    FROM media)
  WHERE typeof(h) = 'text';
CREATE TRIGGER IF NOT EXISTS media_hashes_insert AFTER INSERT ON media BEGIN
  INSERT OR IGNORE INTO media_hashes (hash, role, media_id, created_at)
    SELECT h, 'content', NEW.id, NEW.created_at
    FROM (SELECT CASE WHEN json_valid(NEW.json) THEN json_extract(NEW.json, '$.original.hash') END AS h)
    WHERE typeof(h) = 'text';
END;
CREATE TRIGGER IF NOT EXISTS media_hashes_update AFTER UPDATE OF json ON media BEGIN
  DELETE FROM media_hashes WHERE media_id = NEW.id AND role = 'content'
    AND hash IS NOT (CASE WHEN json_valid(NEW.json) THEN json_extract(NEW.json, '$.original.hash') END);
  INSERT OR IGNORE INTO media_hashes (hash, role, media_id, created_at)
    SELECT h, 'content', NEW.id, NEW.created_at
    FROM (SELECT CASE WHEN json_valid(NEW.json) THEN json_extract(NEW.json, '$.original.hash') END AS h)
    WHERE typeof(h) = 'text';
END;
CREATE TRIGGER IF NOT EXISTS media_hashes_delete AFTER DELETE ON media BEGIN
  DELETE FROM media_hashes WHERE media_id = OLD.id;
END;
`,
  },
  {
    version: 9,
    name: 'jobs-kind-state',
    // `JobQueue.active`: whether an item already has a queued or running job, looked up among the jobs of
    // one kind and state rather than every job (a library import can queue thousands of media jobs).
    sql: `
CREATE INDEX IF NOT EXISTS jobs_kind_state ON jobs(kind, state);
`,
  },
  {
    version: 10,
    name: 'theme-revisions',
    sql: `
CREATE TABLE IF NOT EXISTS theme_revisions (
  theme_id TEXT NOT NULL, rev INTEGER NOT NULL, json TEXT NOT NULL,
  saved_by TEXT, saved_at TEXT NOT NULL, PRIMARY KEY (theme_id, rev));
`,
  },
  {
    version: 11,
    name: 'capped-sessions',
    // Sessions with a cap below full (design/28 §3.2: a phone's 'light'): role 'edit' whatever PIN matched,
    // `pin` the PIN that did (a PIN change ends them), never remembered. A side table rather than a column of
    // `sessions`, so a hub downgraded past this migration never finds a capped cookie (401: fail closed).
    sql: `
CREATE TABLE IF NOT EXISTS capped_sessions (
  id TEXT PRIMARY KEY, role TEXT NOT NULL, cap TEXT NOT NULL, pin TEXT NOT NULL, ua_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS capped_sessions_expiry ON capped_sessions(expires_at);
CREATE INDEX IF NOT EXISTS capped_sessions_pin ON capped_sessions(pin);
`,
  },
  {
    version: 12,
    name: 'auth-global-failures',
    // The hub-wide PIN bucket's own rows (design/28 §4): failures from public addresses only, so a scanner on
    // the public name can no longer lock out the venue PC or a phone on church Wi-Fi.
    sql: `
CREATE TABLE IF NOT EXISTS auth_global_failures (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS auth_global_failures_at ON auth_global_failures(at);
`,
  },
  {
    version: 13,
    name: 'job-paced',
    // Jobs queued during a capped (phone) request, or by a job that was (design/28 §10 items 8 and 11): held
    // while a service is live whatever `settings.phones.enabled` says. A row goes with its job.
    sql: `
CREATE TABLE IF NOT EXISTS job_paced (job_id TEXT PRIMARY KEY);
`,
  },
  {
    version: 14,
    name: 'prerender-store',
    // The tables of the pre-render store (design/29 §1.3, r2b sub-wave 2), all additive and idempotent, nothing
    // copied: heads and their pages (a slide file's index), the keys a save computes per revision, the pictures
    // and the failures of a key, the references each presentation's revisions make to content files (intervals),
    // the backfill's marker and the collector's marks. PR #29's hub (0.9.0) opens a folder at 14 and ignores them:
    // an update again rescans (`refs_scanned`).
    sql: `
CREATE TABLE IF NOT EXISTS slide_heads (
  hash TEXT PRIMARY KEY, bytes INTEGER NOT NULL, objects INTEGER NOT NULL, uses TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS slide_head_pages (
  head TEXT NOT NULL, pos INTEGER NOT NULL, page TEXT NOT NULL, PRIMARY KEY (head, pos));
CREATE INDEX IF NOT EXISTS slide_head_pages_page ON slide_head_pages(page);
CREATE TABLE IF NOT EXISTS prerender_keys (
  presentation_id TEXT NOT NULL, rev INTEGER NOT NULL, slide_id TEXT NOT NULL, key TEXT NOT NULL,
  standby_id TEXT NOT NULL, sig TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (presentation_id, rev, slide_id, key));
CREATE INDEX IF NOT EXISTS prerender_keys_key ON prerender_keys(presentation_id, key);
CREATE INDEX IF NOT EXISTS prerender_keys_standby ON prerender_keys(standby_id);
CREATE TABLE IF NOT EXISTS prerenders (
  presentation_id TEXT NOT NULL, key TEXT NOT NULL, size INTEGER NOT NULL, slide_id TEXT NOT NULL,
  standby_id TEXT NOT NULL, version INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'slide', hash TEXT NOT NULL,
  mime TEXT NOT NULL, bytes INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, opaque INTEGER NOT NULL,
  made_by TEXT, made_role TEXT NOT NULL, last_rev INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (presentation_id, key, size));
CREATE INDEX IF NOT EXISTS prerenders_hash ON prerenders(hash);
CREATE INDEX IF NOT EXISTS prerenders_standby ON prerenders(presentation_id, standby_id);
CREATE TABLE IF NOT EXISTS prerender_failures (
  key TEXT PRIMARY KEY, reason TEXT NOT NULL, made_by TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS file_refs (
  presentation_id TEXT NOT NULL, hash TEXT NOT NULL, first_rev INTEGER NOT NULL, last_rev INTEGER NOT NULL,
  PRIMARY KEY (presentation_id, hash, first_rev));
CREATE INDEX IF NOT EXISTS file_refs_hash ON file_refs(hash);
CREATE TABLE IF NOT EXISTS refs_scanned (
  presentation_id TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (presentation_id, rev));
CREATE TABLE IF NOT EXISTS collect_marks (hash TEXT PRIMARY KEY, since INTEGER NOT NULL);
`,
  },
  {
    // 14 is the pre-render store's (design/29 §1.3): this is the next number after it, so the two lists merge in order.
    version: 15,
    name: 'revision-summaries',
    // One small row per kept presentation revision for the History list (design/28 P2, the title only): a revision is a full
    // copy of the presentation, up to 8 MiB, and listing them parsed every one (57 of 8 MiB: 5.4 s and 2.2 GiB). A side table
    // rather than a column, so the migration stays idempotent (the test re-applies every migration's SQL); nothing is copied
    // here (the library process makes the rows of the revisions that have none, paced: apps/hub/src/revisions.ts). `title_json`
    // is the title as its JSON string literal, so it comes back exactly. The three triggers delete a summary whenever its
    // revision row is replaced, edited or deleted, by any hub: one that opens the folder and does not know this table writes
    // revisions as it always did, and a summary is never wrong or left behind (an INSERT OR REPLACE fires the insert trigger
    // whatever `recursive_triggers` says). An older hub opens a folder at 15 and ignores the table.
    sql: `
CREATE TABLE IF NOT EXISTS revision_summaries (
  presentation_id TEXT NOT NULL, rev INTEGER NOT NULL, title_json TEXT NOT NULL,
  saved_by TEXT, saved_at TEXT NOT NULL, PRIMARY KEY (presentation_id, rev));
CREATE TRIGGER IF NOT EXISTS revision_summaries_replace BEFORE INSERT ON presentation_revisions BEGIN
  DELETE FROM revision_summaries WHERE presentation_id = NEW.presentation_id AND rev = NEW.rev;
END;
CREATE TRIGGER IF NOT EXISTS revision_summaries_delete AFTER DELETE ON presentation_revisions BEGIN
  DELETE FROM revision_summaries WHERE presentation_id = OLD.presentation_id AND rev = OLD.rev;
END;
CREATE TRIGGER IF NOT EXISTS revision_summaries_edit AFTER UPDATE ON presentation_revisions BEGIN
  DELETE FROM revision_summaries WHERE presentation_id = OLD.presentation_id AND rev = OLD.rev;
  DELETE FROM revision_summaries WHERE presentation_id = NEW.presentation_id AND rev = NEW.rev;
END;
`,
  },
  {
    version: 16,
    name: 'revision-saved-at',
    // `Library.pruneRevisions` (run at the end of every save) tests `saved_at` of the revisions of the presentation, and in a row of
    // `presentation_revisions` that small column is stored after the `json` (up to 8 MiB), so SQLite walked every revision's overflow
    // pages to read it even when nothing was deleted: 295 to 305 ms of a save of a 2.2 MiB presentation with 653 revisions, growing
    // with every revision kept (all of the last 30 days are). This index holds `saved_at` and `rev` beside the presentation, so the
    // test never opens a row: the plan is a COVERING INDEX (apps/hub/test/revision-prune.test.ts). Selecting the 50th newest `rev`
    // first does not do it: every older row is still a candidate, and its `saved_at` is still read. Building the index reads every
    // revision once, here (about 0.2 to 0.6 s for 774 MiB of revisions with the folder in the cache, then a disk read of what the
    // revisions hold); nothing is copied. The index is the database's own, kept by any build's INSERT, REPLACE and DELETE, so an older
    // hub opens a folder at 16, ignores it and keeps it right (and its own prune statement is served by it too).
    sql: `
CREATE INDEX IF NOT EXISTS presentation_revisions_saved ON presentation_revisions(presentation_id, saved_at, rev);
`,
  },
  {
    version: 17,
    name: 'deck-fonts',
    // A deck's embedded faces (B3 embedded fonts, `Font.scope`) get a table of their own, beside the library's `fonts`
    // (deepen round 2, D2-2). A hub rolled back to 0.13.0 reads, replaces and deletes faces in `fonts` only, by family,
    // weight, style and unicode-range: with a deck's faces in `fonts` it listed them as library faces (any deck could
    // draw with a deck's subset "Calibri"), its Fonts tab offered them for deletion, and its upload of that family
    // replaced the deck's row. Here 0.13.0 never sees them; the 0.13.0 build opens a folder at 17 and ignores the table.
    // The row is the same `Font` JSON (`scope` included), with `presentation_id` (the scope) as a column so a deck's
    // faces are read by index. The rows an unreleased 0.14.0 draft wrote into `fonts` move here (idempotent: a row is
    // copied once, then removed from `fonts` only when the copy is there).
    sql: `
CREATE TABLE IF NOT EXISTS deck_fonts (
  id TEXT PRIMARY KEY, presentation_id TEXT NOT NULL, family TEXT NOT NULL, weight INTEGER NOT NULL,
  style TEXT NOT NULL, json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS deck_fonts_presentation ON deck_fonts(presentation_id);
INSERT OR IGNORE INTO deck_fonts (id, presentation_id, family, weight, style, json, created_at)
  SELECT id, json_extract(json, '$.scope'), family, weight, style, json, created_at FROM fonts
  WHERE json_valid(json) AND json_type(json, '$.scope') = 'text';
DELETE FROM fonts WHERE json_valid(json) AND json_type(json, '$.scope') = 'text' AND id IN (SELECT id FROM deck_fonts);
`,
  },
  {
    version: 18,
    name: 'stand-in-fonts',
    // The faces of font matches (`Font.standIn`: a Google face under the name of a family the library lacks) get a table
    // of their own, beside `fonts` and `deck_fonts`, for the reason of migration 17: an older build reads, replaces and
    // deletes faces in `fonts` by family, weight and style, and would list "Avenir" as a font the library has. It opens a
    // folder at 18 and ignores the table; the one thing it can do to it is release a file a match shares with a library
    // face, so a family with a file gone is dropped at the next start (`FontService`, `matchesDropped`).
    sql: `
CREATE TABLE IF NOT EXISTS stand_in_fonts (
  id TEXT PRIMARY KEY, family TEXT NOT NULL, weight INTEGER NOT NULL, style TEXT NOT NULL, json TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS stand_in_fonts_family ON stand_in_fonts(family);
`,
  },
  {
    version: 19,
    name: 'deck-comments-links',
    // Comments on a deck's slides and links to one deck (design/31 W11, ADR 0022): beside the deck, never in its JSON,
    // so a comment is no save and an older build, which ignores both tables, neither shows nor loses them.
    sql: `
CREATE TABLE IF NOT EXISTS deck_comments (
  id TEXT PRIMARY KEY, presentation_id TEXT NOT NULL, slide_id TEXT NOT NULL, reply_to TEXT, name TEXT NOT NULL,
  text TEXT NOT NULL, at TEXT NOT NULL, link_id TEXT, resolved_by TEXT);
CREATE INDEX IF NOT EXISTS deck_comments_presentation ON deck_comments(presentation_id, at);
CREATE TABLE IF NOT EXISTS deck_links (
  id TEXT PRIMARY KEY, presentation_id TEXT NOT NULL, secret_hash TEXT NOT NULL, can TEXT NOT NULL,
  notes INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS deck_links_presentation ON deck_links(presentation_id);
`,
  },
  {
    version: 20,
    name: 'accounts',
    // People, their sign-ins, teams, booth computers, and whose each deck, folder and media item is (design/34 §7). All of
    // it beside today's tables: an older build ignores it, does not find people's sessions (so it asks for a PIN), and
    // would show a private deck to anyone with the edit PIN, which is why the first private item marks the database
    // (`NEEDS_FORMAT`, `AccessStore.markPrivate`) and `openDb` refuses one marked for a newer build. What exists gets its
    // rows from `AccessStore.adopt` at the library's start, not here: a migration runs again in no other way.
    // Times are ms since the epoch. Secrets (sessions, links, booth keys) are stored as their SHA-256 only.
    sql: `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, decks INTEGER NOT NULL DEFAULT 0,
  booth TEXT NOT NULL DEFAULT 'none', admin INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL, last_seen INTEGER, named INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS identities (
  sub TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT NOT NULL, created_at INTEGER NOT NULL, last_used INTEGER);
CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, email TEXT, email_key TEXT, secret_hash TEXT, decks INTEGER NOT NULL,
  booth TEXT NOT NULL, admin INTEGER NOT NULL, teams TEXT NOT NULL DEFAULT '[]', created_by TEXT,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_by TEXT, used_at INTEGER, person TEXT);
CREATE INDEX IF NOT EXISTS invitations_email ON invitations(email_key);
CREATE INDEX IF NOT EXISTS invitations_secret ON invitations(secret_hash);
CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, app TEXT NOT NULL, cap TEXT NOT NULL DEFAULT 'full',
  keep INTEGER NOT NULL DEFAULT 0, device TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS user_sessions_user ON user_sessions(user_id);
CREATE TABLE IF NOT EXISTS signin_links (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pending_joins (
  id TEXT PRIMARY KEY, invitation_id TEXT NOT NULL, sub TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL,
  app TEXT NOT NULL, cap TEXT NOT NULL, keep INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS team_members (team_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (team_id, user_id));
CREATE INDEX IF NOT EXISTS team_members_user ON team_members(user_id);
CREATE TABLE IF NOT EXISTS owners (
  kind TEXT NOT NULL, id TEXT NOT NULL, user_id TEXT, PRIMARY KEY (kind, id));
CREATE INDEX IF NOT EXISTS owners_user ON owners(user_id);
CREATE TABLE IF NOT EXISTS shares (
  kind TEXT NOT NULL, id TEXT NOT NULL, with_kind TEXT NOT NULL, with_id TEXT NOT NULL DEFAULT '', can TEXT NOT NULL,
  PRIMARY KEY (kind, id, with_kind, with_id));
CREATE INDEX IF NOT EXISTS shares_with ON shares(with_kind, with_id);
CREATE TABLE IF NOT EXISTS deck_names (
  deck TEXT NOT NULL, what TEXT NOT NULL, now INTEGER NOT NULL, PRIMARY KEY (deck, what)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS deck_names_what ON deck_names(what);
CREATE TABLE IF NOT EXISTS deck_names_done (deck TEXT PRIMARY KEY, rev INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS gone_items (
  kind TEXT NOT NULL, id TEXT NOT NULL, grants TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, id));
CREATE TABLE IF NOT EXISTS comment_authors (comment_id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS link_makers (link_id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS booth_computers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL, pin INTEGER NOT NULL DEFAULT 1,
  lock_after_min INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at INTEGER NOT NULL, last_seen INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS booth_computers_key ON booth_computers(key_hash);
CREATE TABLE IF NOT EXISTS booth_sessions (session_id TEXT PRIMARY KEY, booth_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS access_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT, who_name TEXT, what TEXT NOT NULL, about TEXT,
  ip TEXT);
${ACCESS_UNTOLD_SQL}`,
  },
  {
    version: 21,
    name: 'team-managers',
    // Who manages a team, and what somebody in it was not told yet: `news` is 'added' or 'manager', `news_by` who did it
    // (design/34 §4.3). Beside team_members, which an older build goes on using as it is; the trigger ends a role with the
    // membership in that build too, so that nobody who is put back into a team manages it again unasked.
    sql: `
CREATE TABLE IF NOT EXISTS team_roles (
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  manager INTEGER NOT NULL DEFAULT 0,
  news TEXT,
  news_by TEXT,
  PRIMARY KEY (team_id, user_id)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS team_roles_end AFTER DELETE ON team_members BEGIN
  DELETE FROM team_roles WHERE team_id = OLD.team_id AND user_id = OLD.user_id;
END;
`,
  },
  {
    version: 22,
    name: 'file-news',
    // What somebody else changed about who has a person's deck or folder, until its owner says OK (design/34 §4.2): one
    // row for each thing that can be put back, `was` as the owner last knew it. `about` is 'booth', 'everyone', 'user:ID',
    // 'team:ID' (then was and now are 'view', 'edit' or nothing), 'folder' (then the id of one, or nothing) or
    // 'link:ID' (then what it lets people do). It goes with the item, and when the item gets another owner.
    sql: `
CREATE TABLE IF NOT EXISTS file_news (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  about TEXT NOT NULL,
  was TEXT,
  now TEXT,
  by_name TEXT,
  at INTEGER NOT NULL,
  PRIMARY KEY (kind, id, about)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS file_news_gone AFTER DELETE ON owners BEGIN
  DELETE FROM file_news WHERE kind = OLD.kind AND id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS file_news_given AFTER UPDATE OF user_id ON owners
WHEN OLD.user_id IS NOT NEW.user_id BEGIN
  DELETE FROM file_news WHERE kind = OLD.kind AND id = OLD.id;
END;
`,
  },
  {
    version: 23,
    name: 'trash',
    // What was deleted, for 30 days (design/35 §5): `trash` has a row for each thing somebody deleted, `trash_items` one for
    // every deck and folder in it, whole: `row` is its row of `presentations` or `folders`, `owner` and `shares` what they
    // were. What hangs on a deck by its id (its versions, comments, links, fonts, pictures) stays in its own tables until
    // it is deleted for good. `place` is an owner as in `owners.user_id`, nothing for Booth. `extra`: a deleted team.
    sql: `
CREATE TABLE IF NOT EXISTS trash (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, item TEXT NOT NULL, name TEXT NOT NULL, place TEXT, by_name TEXT,
  at INTEGER NOT NULL, extra TEXT);
CREATE INDEX IF NOT EXISTS trash_at ON trash(at);
CREATE TABLE IF NOT EXISTS trash_items (
  kind TEXT NOT NULL, id TEXT NOT NULL, entry TEXT NOT NULL, owner TEXT, shares TEXT NOT NULL, row TEXT NOT NULL,
  PRIMARY KEY (kind, id));
CREATE INDEX IF NOT EXISTS trash_items_entry ON trash_items(entry);
`,
  },
  {
    version: 24,
    name: 'deck-drafts',
    // What a person changed in a deck on a phone and has not put in yet (design/28 §17.4, ADR 0030): one draft for a
    // person and a deck, with the version it was made from. `draft_rev` counts its saves. A draft outlives its deck
    // and the person's access to it (they may take their own words out), and ends with the person. `draft_refs`: the
    // content files a draft names, as `file_refs` has them for the saved versions. Times are ms since the epoch.
    sql: `
CREATE TABLE IF NOT EXISTS deck_drafts (
  user_id TEXT NOT NULL,
  presentation_id TEXT NOT NULL,
  draft_rev INTEGER NOT NULL,
  base_rev INTEGER NOT NULL,
  base_json TEXT NOT NULL,
  json TEXT NOT NULL,
  slide_id TEXT,
  made_at INTEGER NOT NULL,
  saved_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, presentation_id)
) STRICT;
CREATE INDEX IF NOT EXISTS deck_drafts_deck ON deck_drafts(presentation_id);
CREATE TABLE IF NOT EXISTS draft_refs (
  hash TEXT NOT NULL,
  user_id TEXT NOT NULL,
  presentation_id TEXT NOT NULL,
  PRIMARY KEY (hash, user_id, presentation_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS draft_refs_draft ON draft_refs(user_id, presentation_id);
CREATE TRIGGER IF NOT EXISTS deck_drafts_gone AFTER DELETE ON deck_drafts BEGIN
  DELETE FROM draft_refs WHERE user_id = OLD.user_id AND presentation_id = OLD.presentation_id;
END;
CREATE TRIGGER IF NOT EXISTS deck_drafts_person AFTER DELETE ON users BEGIN
  DELETE FROM deck_drafts WHERE user_id = OLD.id;
END;
`,
  },
  {
    version: 25,
    name: 'playlist-revisions',
    // What a playlist was before (design/28 §17.2 step 4): one full copy a version, a few KB each. `since`: when the
    // person began the changes that this version holds (ms). `playlist_times`: when its service begins (HH:MM), beside
    // the playlist and not in it, because a hub from before this refuses to save a playlist with a field it does not
    // know, and must go on saving those it finds here.
    sql: `
CREATE TABLE IF NOT EXISTS playlist_revisions (
  playlist_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  json TEXT NOT NULL,
  saved_by TEXT,
  saved_at TEXT NOT NULL,
  since INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, rev)
) STRICT;
CREATE TABLE IF NOT EXISTS playlist_times (
  playlist_id TEXT PRIMARY KEY,
  service_time TEXT NOT NULL
) STRICT, WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS playlists_gone AFTER DELETE ON playlists BEGIN
  DELETE FROM playlist_revisions WHERE playlist_id = OLD.id;
  DELETE FROM playlist_times WHERE playlist_id = OLD.id;
END;
`,
  },
  {
    version: 26,
    name: 'settings-revisions',
    // What each settings document was before (design/39 step 0), without keys, volume and hardware (settingshistory.ts).
    // `rev` is the document's own in `settings`. A hub from before this leaves the table alone.
    sql: `
CREATE TABLE IF NOT EXISTS settings_revisions (
  key TEXT NOT NULL,
  rev INTEGER NOT NULL,
  json TEXT NOT NULL,
  saved_by TEXT,
  saved_at TEXT NOT NULL,
  PRIMARY KEY (key, rev)
) STRICT;
`,
  },
  {
    version: 27,
    name: 'services',
    // What each service that was run needs (design/39 §6): its files and, while it runs, the versions it began with. A hub
    // from before this ignores the tables; it locks what is live instead.
    sql: SERVICES_SQL,
  },
  {
    version: 28,
    name: 'media-revisions',
    // What people set on a media item before (design/39 step 3, mediahistory.ts); its files are not versions.
    sql: `
CREATE TABLE IF NOT EXISTS media_revisions (
  media_id TEXT NOT NULL, rev INTEGER NOT NULL, json TEXT NOT NULL, saved_by TEXT, saved_at TEXT NOT NULL,
  PRIMARY KEY (media_id, rev)) STRICT;
CREATE TRIGGER IF NOT EXISTS media_revisions_gone AFTER DELETE ON media BEGIN
  DELETE FROM media_revisions WHERE media_id = OLD.id;
END;
`,
  },
  {
    version: 29,
    name: 'pro7-imports',
    // What the last ProPresenter import brought of each item (design/40 §5.3, pro7Brought.ts). A hub from before this
    // ignores the table.
    sql: `
CREATE TABLE IF NOT EXISTS pro7_imports (
  kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL,
  PRIMARY KEY (kind, id)) STRICT;
`,
  },
  {
    version: 30,
    name: 'playlist-folders',
    // The folders playlists are filed in (design/40 §7). The place is beside the playlist and not in it, as
    // `playlist_times` is, and for the same reason.
    sql: `
CREATE TABLE IF NOT EXISTS playlist_folders (
  id TEXT PRIMARY KEY, rev INTEGER NOT NULL, json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS playlist_places (
  playlist_id TEXT PRIMARY KEY, folder_id TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS playlist_places_folder ON playlist_places(folder_id);
CREATE TRIGGER IF NOT EXISTS playlist_places_gone AFTER DELETE ON playlists BEGIN
  DELETE FROM playlist_places WHERE playlist_id = OLD.id;
END;
`,
  },
  {
    version: 31,
    name: 'guest-dropoffs',
    // Sponsored drop-off links and quarantined guest submissions (Bridge B1/B3): untrusted submissions stay
    // isolated from `presentations` until a trusted user explicitly accepts them.
    sql: `
CREATE TABLE IF NOT EXISTS dropoff_links (
  id TEXT PRIMARY KEY,
  secret_hash BLOB NOT NULL,
  title TEXT NOT NULL,
  sponsor_id TEXT,
  sponsor_name TEXT NOT NULL,
  target_booth INTEGER NOT NULL DEFAULT 0,
  folder_id TEXT,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS dropoff_links_expires ON dropoff_links(expires_at);

CREATE TABLE IF NOT EXISTS guest_submissions (
  id TEXT PRIMARY KEY,
  dropoff_id TEXT NOT NULL REFERENCES dropoff_links(id) ON DELETE CASCADE,
  receipt_hash BLOB NOT NULL,
  guest_name TEXT NOT NULL,
  deck_title TEXT NOT NULL,
  deck_json TEXT NOT NULL,
  slide_count INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  accepted_presentation_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS guest_submissions_dropoff ON guest_submissions(dropoff_id, updated_at);
`,
  },
  {
    version: 32,
    name: 'taken-changes',
    // The changes computers made without the hub, by id, and what each became (design/42 §5, takenchanges.ts). A hub from
    // before this has no such ids sent to it that it would look at.
    sql: `
CREATE TABLE IF NOT EXISTS taken_changes (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, entity_id TEXT NOT NULL, taken_at INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS taken_changes_at ON taken_changes (taken_at);
`,
  },
  {
    version: 33,
    name: 'guest-pictures',
    // The pictures that came with guests' decks (guestpictures.ts): their files wait apart from the library's.
    sql: `
CREATE TABLE IF NOT EXISTS guest_pictures (
  dropoff_id TEXT NOT NULL REFERENCES dropoff_links(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  mime TEXT,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (dropoff_id, hash)
) STRICT;
-- Which of them a submission's slides name, and as what (a list of id, hash and name).
CREATE TABLE IF NOT EXISTS guest_submission_pictures (
  submission_id TEXT PRIMARY KEY REFERENCES guest_submissions(id) ON DELETE CASCADE,
  json TEXT NOT NULL
) STRICT;
`,
  },
  {
    version: 34,
    name: 'band',
    // What the band keeps beside songs and plans (design/44). `owner`: a person's id, 'device:<id>' where the hub has no
    // accounts, or '' for everybody. `band_played` outlives the record of its service (prd/16 PLAN-6); `gone`: taken out
    // by hand, `service_id` starts with 'hand:' for one that was added so. An older build ignores all of it.
    sql: `
CREATE TABLE IF NOT EXISTS band_docs (
  owner TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL,
  by TEXT, by_id TEXT, json TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (owner, kind, id)) STRICT;
CREATE TABLE IF NOT EXISTS band_played (
  service_id TEXT NOT NULL, item TEXT NOT NULL, song TEXT NOT NULL, title TEXT NOT NULL, key TEXT, at INTEGER NOT NULL,
  streamed INTEGER, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (service_id, item)) STRICT;
CREATE INDEX IF NOT EXISTS band_played_song ON band_played (song, at);
CREATE INDEX IF NOT EXISTS band_played_at ON band_played (at);
CREATE TABLE IF NOT EXISTS band_records (
  service_id TEXT PRIMARY KEY, playlist_id TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, rehearsal INTEGER NOT NULL DEFAULT 0,
  json TEXT NOT NULL, settled TEXT NOT NULL DEFAULT '[]') STRICT;
CREATE TABLE IF NOT EXISTS band_codes (
  id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, kind TEXT NOT NULL, plan TEXT, person TEXT, role TEXT, name TEXT NOT NULL,
  pdfs INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS band_push (
  device TEXT PRIMARY KEY, person TEXT, json TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS band_devices (
  id TEXT PRIMARY KEY, person TEXT, name TEXT NOT NULL, instrument TEXT, code TEXT, last INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT '[]', gone INTEGER NOT NULL DEFAULT 0) STRICT;
`,
  },
  {
    version: 35,
    name: 'assistants',
    // Assistants somebody let in (design/52 §6.2), and their keys as digests. An older build ignores both, and has no address
    // where a key would count.
    sql: `
CREATE TABLE IF NOT EXISTS assistants (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client TEXT NOT NULL, name TEXT NOT NULL, audience TEXT NOT NULL,
  renew_hash TEXT NOT NULL, was_hash TEXT, renewed_at INTEGER NOT NULL, created_at INTEGER NOT NULL, last_used INTEGER,
  ends_at INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS assistants_user ON assistants (user_id);
CREATE INDEX IF NOT EXISTS assistants_renew ON assistants (renew_hash);
CREATE TABLE IF NOT EXISTS assistant_keys (
  hash TEXT PRIMARY KEY, assistant TEXT NOT NULL, until INTEGER NOT NULL) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS assistant_keys_of ON assistant_keys (assistant);
`,
  },
  {
    version: 36,
    name: 'assistant-decks',
    // The assistants that somebody let work on their decks, on a hub where that is being tried (design/52 §5.2).
    sql: `
CREATE TABLE IF NOT EXISTS assistant_decks (assistant TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;
`,
  },
];

/**
 * The running service's resolved copy, once per id (live-by-ref, design/29 §2.3 M2): the id is the SHA-256 (hex)
 * of the exact UTF-8 bytes in `json`, kept twice (copy 0 and 1) and verified on every read; snapshots and journal
 * rows name the copy instead of holding it. Part of LIVE_SCHEMA, and created by the live service itself when it
 * runs on another database (the one-process hub keeps its live tables in ordo.db, which has a migration list this
 * table is not in: it has no version, and a hub from before this ignores it).
 */
export const LIVE_RESOLVED_SQL = `
CREATE TABLE IF NOT EXISTS live_resolved (
  resolved_id TEXT NOT NULL, copy INTEGER NOT NULL, bytes INTEGER NOT NULL, json BLOB NOT NULL, saved_at INTEGER NOT NULL,
  PRIMARY KEY (resolved_id, copy));
`;

/**
 * The running service's cue list, once per id (live-by-ref follow-up, design/29 §2.3 M2): the id is the SHA-256 (hex) of
 * the exact UTF-8 bytes in `json`, verified on every read. It is built once at the goLive and never changes (the reducer
 * keeps the array), so the snapshot names it beside the copy instead of writing it again each time it is taken; one
 * row, because the cue list can be derived from the copy it belongs to when the row is torn (the restore does, with a
 * warning). Created the way `live_resolved` is.
 */
export const LIVE_CUES_SQL = `
CREATE TABLE IF NOT EXISTS live_cues (
  cues_id TEXT NOT NULL PRIMARY KEY, bytes INTEGER NOT NULL, json BLOB NOT NULL, saved_at INTEGER NOT NULL);
`;

/**
 * The live process's own database (design/25): journal, snapshots and the cached copies of library data it
 * needs to run a service while the library process is down. Separate from ordo.db so a library failure (a
 * long write lock, a corrupt page) cannot stall or break the live service.
 */
export const LIVE_SCHEMA = `
CREATE TABLE IF NOT EXISTS live_journal (
  seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, cmd_id TEXT, kind TEXT NOT NULL DEFAULT 'event', event_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS live_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL, json TEXT NOT NULL, saved_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS live_snapshot_prev (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER NOT NULL, json TEXT NOT NULL, saved_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS live_kv (key TEXT PRIMARY KEY, json TEXT NOT NULL, saved_at INTEGER NOT NULL);
${LIVE_RESOLVED_SQL}${LIVE_CUES_SQL}`;

export function openLiveDb(file: string): DB {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 1000');
  db.exec(LIVE_SCHEMA);
  return db;
}

/**
 * The live process's connection to ordo.db, for sessions, signing in, the PIN-setup flag, and at Go live which decks
 * Booth may have. No migrations, a
 * short busy timeout (a write waits at most 50 ms for the library process's lock, and callers treat a busy
 * error as "skip this time"), and no automatic checkpoints: the library process owns the WAL.
 */
export function openSharedDb(file: string): DB {
  const db = new Database(file, { fileMustExist: true });
  db.pragma('busy_timeout = 50');
  // As the library's own connection: a commit here waits for no disk (a sign-in must not hold up a GO).
  db.pragma('synchronous = NORMAL');
  db.pragma('wal_autocheckpoint = 0');
  return db;
}

/**
 * Runs `fn` as one step that has the write lock from the start. A plain transaction that reads first and writes later is
 * refused at once when the hub's other process commits in between (a PIN sign-in, a session's last use), and no
 * `busy_timeout` helps then: the save answered 500. So every such step goes through here, or asks for `.immediate()`
 * itself. Inside another transaction it is a part of that one, whose own start is what counts.
 */
export const writeTx = <T>(db: DB, fn: () => T): T => db.transaction(fn).immediate();

/** Apply `migrations` (an older build's list in tests) past the database's `user_version`. */
export function migrate(
  db: DB,
  migrations: readonly { version: number; sql: string }[] = MIGRATIONS,
): number {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (const m of migrations) {
    if (m.version <= current) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.pragma(`user_version = ${m.version}`);
    })();
  }
  return db.pragma('user_version', { simple: true }) as number;
}

/** `meta` key: the library format a build must know to open this database (design/34 §7); absent: any build may. */
export const NEEDS_FORMAT = 'needs_format';
/**
 * The library format this build knows. 1: private decks (design/34), which a build that does not know them would show to
 * everyone with the edit PIN. 2: decks of teams and the trash (design/35). Raise it only for the like: data an older build would give away or destroy.
 */
export const LIBRARY_FORMAT = 3;
/** Marks a library with private decks. */
export const PRIVATE_FORMAT = 1;
/** Marks one with decks that are a team's, or with something in the trash (design/35): an older build loses both. */
export const PLACES_FORMAT = 2;
/** Marks one with several rooms (design/39 §8): an older build would run them all as one. */
export const ROOMS_FORMAT = 3;

/**
 * Refuses a database that needs a newer ordo, before the migrations, so nothing is written to it. A mark that cannot be
 * read counts as newer.
 */
export function refuseNewerDb(db: DB, format = LIBRARY_FORMAT): void {
  if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'`).get()) return;
  const r = db.prepare(`SELECT value FROM meta WHERE key = ?`).get(NEEDS_FORMAT) as
    | { value: string }
    | undefined;
  if (r && !(Number(r.value) <= format))
    throw new Error(
      'This library needs a newer ordo: it holds rooms, or private or team decks, which this version would mix up, show to everyone or lose. Start the newer version again.',
    );
}

/** Set beside the mark of a library that has rooms and never had a private deck: for access it is not a marked one. */
export const NOT_PRIVATE = 'needs_format_not_private';
export function markRooms(db: DB): void {
  const put = db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`);
  if (put.run(NEEDS_FORMAT, String(ROOMS_FORMAT)).changes) put.run(NOT_PRIVATE, '1');
  db.prepare(`UPDATE meta SET value = ? WHERE key = ? AND CAST(value AS INTEGER) < ?`).run(
    String(ROOMS_FORMAT),
    NEEDS_FORMAT,
    ROOMS_FORMAT,
  );
}

export function openDb(file: string): DB {
  const db = new Database(file);
  try {
    refuseNewerDb(db);
  } catch (e) {
    db.close();
    throw e;
  }
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function nowIso(): string {
  return new Date().toISOString();
}
