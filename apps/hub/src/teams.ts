/**
 * Teams as everyone in Decks may know them (design/34 §4.3): the name, how many people, and who manages it. Who is in one is
 * told to its own people and to admins only (`People.teams`).
 */
import type { TeamMember, TeamRow } from '@ordo/protocol';
import type { DB } from './db.ts';

/** Somebody who can act for a team: signed-in people are only let near teams with Decks, and a suspended one is not here. */
export const ACTS = `u.state = 'active' AND (u.decks = 1 OR u.admin = 1)`;

/** Every team, by name; one of them with `id`. */
export function teamRows(db: DB, id?: string): TeamRow[] {
  const teams = db
    .prepare(`SELECT id, name FROM teams WHERE id = coalesce(?, id) ORDER BY name COLLATE NOCASE, id`)
    .all(id ?? null) as { id: string; name: string }[];
  const count = db.prepare(`SELECT COUNT(*) AS n FROM team_members WHERE team_id = ?`);
  const managers = db.prepare(
    `SELECT u.name AS name FROM team_roles m JOIN users u ON u.id = m.user_id
      WHERE m.team_id = ? AND m.manager = 1 AND ${ACTS} ORDER BY u.name COLLATE NOCASE, u.id`,
  );
  return teams.map((t) => ({
    ...t,
    count: (count.get(t.id) as { n: number }).n,
    managers: (managers.all(t.id) as { name: string }[]).map((m) => m.name),
  }));
}

export function teamMembers(db: DB, team: string): TeamMember[] {
  return (
    db
      .prepare(
        `SELECT u.id AS id, u.name AS name, r.manager AS manager FROM team_members m JOIN users u ON u.id = m.user_id
           LEFT JOIN team_roles r ON r.team_id = m.team_id AND r.user_id = m.user_id
          WHERE m.team_id = ? ORDER BY u.name COLLATE NOCASE, u.id`,
      )
      .all(team) as { id: string; name: string; manager: number | null }[]
  ).map(({ manager, ...m }) => ({ ...m, ...(manager ? { manager: true as const } : {}) }));
}

/** Who may invite people: named where somebody looks for a person who is not here. */
export const adminNames = (db: DB): string[] =>
  (
    db
      .prepare(`SELECT name FROM users WHERE admin = 1 AND state = 'active' ORDER BY name COLLATE NOCASE, id`)
      .all() as { name: string }[]
  ).map((r) => r.name);
