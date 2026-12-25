import { configDefaults, defineConfig } from 'vitest/config';

/**
 * Tests that time a thread against a bound of a few milliseconds, so they run alone: after every other test file
 * has finished (`sequence.groupOrder`), with nothing else of this run on the CPUs. Beside the rest of the suite the
 * kernel takes the measured thread off its CPU for one or two scheduler ticks (4 or 8 ms at 250 Hz) and the test
 * measures that instead of the product (docs/handoff-prepare-away-gap.md, "Resolution").
 */
const ALONE = ['apps/output/src/prepare.away.browser.test.ts'];

const shared = { environment: 'node', testTimeout: 30000 } as const;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          ...shared,
          name: 'unit',
          include: [
            'packages/*/src/**/*.test.ts',
            'apps/*/src/**/*.test.ts',
            'apps/*/test/**/*.test.ts',
            'tools/**/*.test.ts',
            // The e2e suite's own checks (its port table); the Playwright specs are *.spec.ts.
            'e2e/*.test.ts',
          ],
          exclude: [...configDefaults.exclude, ...ALONE],
          sequence: { groupOrder: 0 },
        },
      },
      {
        test: {
          ...shared,
          name: 'alone',
          include: ALONE,
          // One file at a time, should a second be listed.
          poolOptions: { forks: { singleFork: true } },
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
