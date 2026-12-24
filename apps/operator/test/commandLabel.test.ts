import { LiveCommand } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { commandLabel } from '../src/core/commandLabel.ts';

describe('commandLabel', () => {
  it('names a command as the page does, never by its code', () => {
    const cmd = (c: unknown) => commandLabel(LiveCommand.parse(c) as Parameters<typeof commandLabel>[0]);
    expect(cmd({ k: 'goLive', playlistId: 'p' })).toBe('Go live');
    expect(cmd({ k: 'clear', layer: 'lowerThird', at: 0 })).toBe('Clear banner');
    expect(cmd({ k: 'clear', layer: 'all', at: 0 })).toBe('Clear all to black');
    expect(cmd({ k: 'message.send', id: 'm', text: 'x', at: 0 })).toBe('Send stage message');
  });
});
