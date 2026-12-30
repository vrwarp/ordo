import { expect, it, vi } from 'vitest';
import { ArmFailures } from './arm-failures.ts';

it('a file found corrupt starts its backoff again, not where the outage before had left it', () => {
  vi.useFakeTimers({ now: 0 });
  try {
    const f = new ArmFailures({ diagLog: () => undefined } as never);
    const waits = () => f.errors.get('si:abc')!.until - Date.now();
    f.armFailed('si:abc', 'HTTP 503', 'unavailable');
    const first = waits();
    f.armFailed('si:abc', 'HTTP 503', 'unavailable');
    expect(waits()).toBeGreaterThan(first);
    f.forgetFiles(['abc']);
    expect(f.errorBlocks('si:abc')).toBe(false);
    f.armFailed('si:abc', 'HTTP 503', 'unavailable');
    expect(waits()).toBe(first);
  } finally {
    vi.useRealTimers();
  }
});
