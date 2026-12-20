// Types of tools/e2e-switches.mjs (0.16.0 SO-2 / SO-5, the TEST-ONLY build-time switch override).
import type { Plugin as VitePlugin } from 'vite';

export const E2E_SWITCHES_ENV: 'ORDO_E2E_SWITCHES';
export const E2E_SWITCHES: readonly string[];
export function e2eSwitches(env?: Record<string, string | undefined>): string[];
export function switchSource(code: string, names: readonly string[]): string;
export function viteE2eSwitches(env?: Record<string, string | undefined>): VitePlugin[];
export function esbuildE2eSwitches(env?: Record<string, string | undefined>): {
  name: string;
  setup(b: unknown): void;
}[];
