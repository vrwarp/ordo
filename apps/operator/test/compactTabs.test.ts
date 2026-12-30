/**
 * The compact layout's tab model (design/28 decision 4, §2.2; src/views/compact/tabs.ts): which tab a route
 * belongs to, detail screens, where Back leads and when it is the browser's own back.
 */
import { describe, expect, it } from 'vitest';
import { parseRoute, type Route } from '../src/lib/route.ts';
import {
  backTarget,
  isBackToParent,
  isDetail,
  nextTrail,
  parentOf,
  sameScreen,
  tabOf,
  type Trail,
} from '../src/views/compact/tabs.ts';
import { resetScrollForTests, saveScroll, scrollTopFor } from '../src/views/compact/trail.ts';

const r = (hash: string): Route => parseRoute(hash)!;

describe('tabOf and isDetail', () => {
  it('maps the compact routes to their tabs', () => {
    expect(tabOf(r('#/playlists'))).toBe('plans');
    expect(tabOf(r('#/playlists/p1'))).toBe('plans');
    expect(tabOf(r('#/library'))).toBe('library');
    expect(tabOf(r('#/previews/s1'))).toBe('library');
    expect(tabOf(r('#/previews/s1/sl2'))).toBe('library');
    expect(tabOf(r('#/view/s1'))).toBe('library');
    expect(tabOf(r('#/view/s1/p1/i1'))).toBe('plans');
    expect(tabOf(r('#/library/media'))).toBe('media');
    expect(tabOf(r('#/library/themes'))).toBeUndefined();
    expect(tabOf(r('#/settings/general'))).toBeUndefined();
  });

  it('a plan, a presentation, its words and its previews are detail screens', () => {
    expect(isDetail(r('#/view/s1'))).toBe(true);
    expect(isDetail(r('#/edit/s1'))).toBe(true);
    expect(isDetail(r('#/playlists/p1'))).toBe(true);
    expect(isDetail(r('#/previews/s1'))).toBe(true);
    expect(isDetail(r('#/playlists'))).toBe(false);
    expect(isDetail(r('#/library'))).toBe(false);
    expect(isDetail(r('#/library/media'))).toBe(false);
  });
});

describe('Back', () => {
  it('leads to the list of the tab, or to what the screen is of', () => {
    expect(parentOf(r('#/playlists/p1'))).toEqual({ name: 'playlists' });
    expect(parentOf(r('#/previews/s1/sl2'))).toEqual({ name: 'view', id: 's1' });
    expect(parentOf(r('#/edit/s1'))).toEqual({ name: 'view', id: 's1' });
    expect(parentOf(r('#/view/s1'))).toEqual({ name: 'library', tab: 'presentations' });
    expect(parentOf(r('#/view/s1/p1/i1'))).toEqual({ name: 'playlists', id: 'p1' });
  });

  it('is the browser’s back when the previous screen was the parent', () => {
    expect(backTarget(r('#/view/s1'), r('#/library'))).toBe('history');
    expect(backTarget(r('#/previews/s1/sl2'), r('#/view/s1/p1/i1'))).toBe('history');
    expect(backTarget(r('#/edit/s1'), r('#/view/s1'))).toBe('history');
    expect(backTarget(r('#/playlists/p1'), r('#/playlists'))).toBe('history');
    expect(backTarget(r('#/view/s1/p1/i1'), r('#/playlists/p1'))).toBe('history');
  });

  it('replaces with the parent after a deep link, a reload or another tab', () => {
    expect(backTarget(r('#/previews/s1'), undefined)).toEqual({ name: 'view', id: 's1' });
    expect(backTarget(r('#/view/s1'), r('#/library/media'))).toEqual({
      name: 'library',
      tab: 'presentations',
    });
    expect(backTarget(r('#/playlists/p1'), r('#/library'))).toEqual({ name: 'playlists' });
  });

  it('the trail keeps the previous screen across slides of the same previews', () => {
    let trail: Trail = {};
    for (const h of ['#/view/s1', '#/previews/s1', '#/previews/s1/sl2', '#/previews/s1/sl3'])
      trail = nextTrail(trail, r(h));
    expect(trail.previous).toEqual(r('#/view/s1'));
    expect(backTarget(trail.current!, trail.previous)).toBe('history');
    expect(sameScreen(r('#/previews/s1/a'), r('#/previews/s2/a'))).toBe(false);
    expect(sameScreen(r('#/library'), r('#/library/media'))).toBe(false);
  });
});

describe('scroll position', () => {
  it('recognizes returning to a parent screen vs stepping slides or drilling forward', () => {
    expect(isBackToParent(r('#/previews/s1/sl2'), r('#/view/s1'))).toBe(true);
    expect(isBackToParent(r('#/previews/s1/sl2'), r('#/view/s1/p1/i1'))).toBe(true);
    expect(isBackToParent(r('#/edit/s1'), r('#/view/s1'))).toBe(true);
    expect(isBackToParent(r('#/view/s1'), r('#/library'))).toBe(true);
    expect(isBackToParent(r('#/view/s1/p1/i1'), r('#/playlists/p1'))).toBe(true);
    expect(isBackToParent(r('#/previews/s1/sl1'), r('#/previews/s1/sl2'))).toBe(false);
    expect(isBackToParent(r('#/library'), r('#/view/s1'))).toBe(false);
    expect(isBackToParent(r('#/view/s1/p1/i1'), r('#/view/s2/p1/i2'))).toBe(false);
  });

  it('resets scroll between preview slides and restores the deck scroll position on Back', () => {
    resetScrollForTests();
    // Open library, scroll down, open a deck.
    expect(scrollTopFor(r('#/library'))).toBe(0);
    saveScroll(r('#/library'), 420);
    expect(scrollTopFor(r('#/view/s1'))).toBe(0);
    // Scroll down the deck, open a slide preview, step across slides (always 0).
    saveScroll(r('#/view/s1'), 780);
    expect(scrollTopFor(r('#/previews/s1/sl1'))).toBe(0);
    saveScroll(r('#/previews/s1/sl1'), 300);
    expect(scrollTopFor(r('#/previews/s1/sl2'))).toBe(0);
    expect(scrollTopFor(r('#/previews/s1/sl1'))).toBe(0);
    // Going back to the deck restores its saved scroll position (and is idempotent under StrictMode).
    expect(scrollTopFor(r('#/view/s1'))).toBe(780);
    expect(scrollTopFor(r('#/view/s1'))).toBe(780);
    // Going back to the library restores the library's scroll position.
    expect(scrollTopFor(r('#/library'))).toBe(420);
    // Opening the deck forward again starts at the top.
    expect(scrollTopFor(r('#/view/s1'))).toBe(0);
  });
});
