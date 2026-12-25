import { describe, expect, it } from 'vitest';
import { backupTime } from '../src/views/settings/BackupsPage.tsx';

describe('the backups list', () => {
  it('names a backup by its date, and by its time when it was made by hand', () => {
    const at = new Date(2026, 11, 24, 10, 15);
    const date = at.toLocaleString(undefined, { dateStyle: 'medium' });
    expect(backupTime('ordo-2026-12-24.db')).toBe(date);
    expect(backupTime('ordo-2026-12-24-101502.db')).toBe(
      at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
    );
    expect(backupTime('other.db')).toBe('other.db');
  });
});
