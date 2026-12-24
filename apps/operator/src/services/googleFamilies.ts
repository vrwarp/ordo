/**
 * Which missing families Google Fonts has itself, for the Fonts page's 'Missing fonts' and a PowerPoint import's card and
 * report (a ProPresenter import's card reads it from the job). The hub answers from its bundled list, without the internet, and the list never changes while it runs: each
 * family is asked for once.
 */
import { api } from '@ordo/client';
import type { GoogleFontFamily } from '@ordo/protocol';
import { useEffect } from 'react';
import { create } from 'zustand';
import { fontKey } from '../lib/fontMatches.ts';

/** By `fontKey(family)`: the family as Google spells it, null when it has none; absent until the hub has answered. */
export type GoogleNames = Readonly<Record<string, string | null>>;

export const useGoogleNames = create<{ names: GoogleNames }>(() => ({ names: {} }));

const PARALLEL = 4;
const asked = new Set<string>();

/** Ask for the families not asked for yet. Never rejects: one without an answer is asked for again next time. */
export async function findGoogleFamilies(families: readonly string[]): Promise<void> {
  const left = [...new Set(families.map(fontKey))].filter((k) => k && !asked.has(k));
  for (const k of left) asked.add(k);
  const next = async (): Promise<void> => {
    for (let k = left.shift(); k !== undefined; k = left.shift()) {
      const key = k;
      try {
        // A family of exactly this name is always the first of the list.
        const [first] = await api<GoogleFontFamily[]>(`/fonts/google/search?q=${encodeURIComponent(key)}`);
        const name = first && fontKey(first.family) === key ? first.family : null;
        useGoogleNames.setState((s) => ({ names: { ...s.names, [key]: name } }));
      } catch {
        asked.delete(key);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, next));
}

/** The answers for `families`, asked for while `on` (the hub answers only a session with full access). */
export function useGoogleFamilies(families: readonly string[], on: boolean): GoogleNames {
  const list = families.join('\n');
  useEffect(() => {
    if (on && list) void findGoogleFamilies(list.split('\n'));
  }, [list, on]);
  return useGoogleNames((s) => s.names);
}
