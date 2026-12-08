import { describe, expect, it } from 'vitest';
import { securityHeaders } from '../src/static.ts';

/**
 * O46 (Q167): the output window is cross-origin isolated by Document-Isolation-Policy, so its link and render workers
 * share the GO counter (packages/renderer/src/go-counter.ts), and it keeps its opener (no COOP, ADR 0003).
 */
describe('output isolation', () => {
  it('the output is isolated (credentialless) without COOP; the other apps and the API are not', () => {
    const out = securityHeaders('output', { https: true, host: 'out1.example.org' });
    expect(out['Document-Isolation-Policy']).toBe('isolate-and-credentialless');
    expect(out['Cross-Origin-Opener-Policy']).toBeUndefined();
    for (const app of ['operator', 'stage', 'api'] as const)
      expect(securityHeaders(app, { https: true, host: '' })['Document-Isolation-Policy']).toBeUndefined();
  });
});
