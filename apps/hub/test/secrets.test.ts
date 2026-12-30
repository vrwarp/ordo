import { describe, expect, it } from 'vitest';
import { digest, isSecret, newSecret, sha256 } from '../src/secrets.ts';

describe('the secrets of links, cookies and codes', () => {
  it('knows a secret by its digest, and no other', () => {
    const s = newSecret();
    expect(s).toMatch(/^[\w-]{43}$/);
    expect(newSecret(16)).toMatch(/^[\w-]{22}$/);
    expect(isSecret(s, digest(s))).toBe(true);
    expect(isSecret(s, Buffer.from(sha256(s), 'hex'))).toBe(true);
    expect(isSecret(newSecret(), digest(s))).toBe(false);
  });

  it('opens nothing on a damaged row, and does not throw', () => {
    const s = newSecret();
    for (const kept of [Buffer.alloc(0), digest(s).subarray(0, 31), Buffer.from('not hex', 'hex')])
      expect(isSecret(s, kept)).toBe(false);
  });
});
