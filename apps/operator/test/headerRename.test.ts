/**
 * 0.16.0 SO-1 deepen: a header is renamed in its row (double-click the title in the playlist editor), as well as in its
 * settings panel. `renamedHeader` is the edit both share; the row offers the rename only where the editor passes it
 * (not while the playlist is locked, nor in the live pane).
 */
import type { PlaylistItem } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlaylistItemRowContent } from '../src/components/PlaylistItemRow.tsx';
import { renamedHeader } from '../src/lib/playlistItems.ts';

const h = { id: 'h', kind: 'header', title: 'Worship' } as Extract<PlaylistItem, { kind: 'header' }>;
const lookup = { presentation: () => undefined, media: () => undefined };

describe('renaming a header in its row (SO-1)', () => {
  it('trims, bounds to 200 characters, and leaves an unchanged title alone', () => {
    expect(renamedHeader(h, '  Message  ')).toEqual({ ...h, title: 'Message' });
    expect(renamedHeader(h, 'x'.repeat(300))?.title).toHaveLength(200);
    expect(renamedHeader(h, 'Worship')).toBeUndefined();
    expect(renamedHeader(h, '  Worship ')).toBeUndefined();
  });
  it('an empty title is kept empty (the row then reads "Header")', () => {
    expect(renamedHeader(h, '   ')).toEqual({ ...h, title: '' });
  });
  it('the row offers the rename only when given it', () => {
    const row = (onRenameHeader?: (t: string) => void) =>
      renderToStaticMarkup(
        createElement(PlaylistItemRowContent, {
          item: h,
          index: 0,
          lookup,
          ...(onRenameHeader ? { onRenameHeader } : {}),
        }),
      );
    expect(row(() => undefined)).toContain('data-header-rename');
    expect(row(() => undefined)).toContain('Double-click to rename');
    expect(row()).not.toContain('data-header-rename');
    expect(row()).toContain('Worship');
  });
});
