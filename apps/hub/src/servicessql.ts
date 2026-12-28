/** The tables of services.ts: the services this hub ran and what each pins. */
export const SERVICES_SQL = `
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY, room TEXT NOT NULL, playlist_id TEXT NOT NULL, name TEXT NOT NULL, started_at INTEGER NOT NULL, started_by TEXT,
  ended_at INTEGER, ended_by TEXT, decks TEXT NOT NULL, left_out TEXT NOT NULL DEFAULT '[]') STRICT;
CREATE INDEX IF NOT EXISTS services_started ON services (started_at);
CREATE TABLE IF NOT EXISTS pinned_files (
  hash TEXT NOT NULL, service_id TEXT NOT NULL, PRIMARY KEY (hash, service_id)) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS pinned_files_service ON pinned_files (service_id);
CREATE TABLE IF NOT EXISTS pinned_revisions (
  kind TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, service_id TEXT NOT NULL,
  PRIMARY KEY (kind, id, rev, service_id)) STRICT, WITHOUT ROWID;
`;
