import type { Theme } from '@ordo/domain';
import { create } from 'zustand';
import { same } from '../lib/jsonEqual.ts';

/** Why a song was not given the theme's new look. */
export type NotUpdated = {
  id: string;
  title: string;
  why: 'view' | 'unsaved' | 'editing' | 'changed' | 'hub' | 'refused';
  /** Who edits it, or what the hub said. */
  detail?: string;
};

/** A theme was saved with another look: the songs that use it can be given it (views/library/ThemeOffer.tsx). */
export type ThemeOffer = {
  /** The songs are being updated. */
  busy?: { done: number; total: number };
  /** What came of it, when some were not updated. */
  result?: { updated: number; not: NotUpdated[] };
};

/** By theme. Nothing in a song changes until the person accepts; "Leave them" takes the offer away. */
export const useThemeOffers = create<Record<string, ThemeOffer>>(() => ({}));

export function setThemeOffer(id: string, offer: ThemeOffer): void {
  useThemeOffers.setState({ [id]: offer });
}

export function dropThemeOffer(id: string): void {
  useThemeOffers.setState(({ [id]: _, ...rest }) => rest, true);
}

/** Offer `after` to the songs, if it gives them another look than `before`: a name or the style of new text boxes does not. */
export function offerTheme(before: Theme, after: Theme): void {
  if (same(before.text, after.text) && same(before.lyricBox, after.lyricBox)) return;
  // Being updated now: what is left is counted against the theme as it is then.
  if (!useThemeOffers.getState()[after.id]?.busy) setThemeOffer(after.id, {});
}
