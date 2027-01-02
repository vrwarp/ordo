import { describe, expect, it } from 'vitest';
import { guided, type InstallEnv } from './install.ts';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const env = (userAgent: string, more: Partial<InstallEnv> = {}): InstallEnv => ({
  userAgent,
  touchPoints: 0,
  installed: false,
  prompts: false,
  ...more,
});

describe('where the guide to installing by hand is offered', () => {
  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
  it.each([
    ['an iPhone', env(iphone, { touchPoints: 5 }), true],
    ['an iPad, which says it is a Mac', env(`${MAC} Version/18.5 Safari/605.1.15`, { touchPoints: 5 }), true],
    ['Safari 17 on a Mac', env(`${MAC} Version/17.4.1 Safari/605.1.15`), true],
    ['Safari 16 on a Mac, which has no Add to Dock', env(`${MAC} Version/16.6 Safari/605.1.15`), false],
    ['Firefox on Android', env('Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0'), true],
    [
      'Firefox on a Mac',
      env('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0'),
      false,
    ],
    [
      'Firefox on Windows',
      env('Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0'),
      false,
    ],
    [
      'Chrome, which asks by itself',
      env('Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile Safari/537.36', { prompts: true }),
      false,
    ],
    ['the installed app', env(iphone, { touchPoints: 5, installed: true }), false],
  ])('%s', (_name, e, yes) => expect(guided(e)).toBe(yes));
});
