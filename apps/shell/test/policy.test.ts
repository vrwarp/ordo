import { describe, expect, it } from 'vitest';
import {
  connectPage,
  hubSite,
  isHubUrl,
  LEAVE,
  LEAVE_QUESTION,
  normalizeHubAddress,
  parseFeatures,
  screenWindow,
  startupSwitches,
} from '../src/policy.ts';

describe('normalizeHubAddress', () => {
  it('keeps a scheme and guesses one from the shape of the address', () => {
    expect(normalizeHubAddress('https://op.venue.example')?.href).toBe('https://op.venue.example/');
    expect(normalizeHubAddress('op.venue.example')?.protocol).toBe('https:');
    expect(normalizeHubAddress('192.168.1.20:8765')?.href).toBe('http://192.168.1.20:8765/');
    expect(normalizeHubAddress('nas')?.protocol).toBe('http:');
    expect(normalizeHubAddress('op.localhost:8765')?.protocol).toBe('http:');
  });
  it('refuses what is not an http(s) address', () => {
    expect(normalizeHubAddress('')).toBeNull();
    expect(normalizeHubAddress('file:///etc/passwd')).toBeNull();
    expect(normalizeHubAddress('javascript://x')).toBeNull();
    expect(normalizeHubAddress('https://user:pw@op.venue.example')).toBeNull();
  });
});

describe('hubSite', () => {
  it('lists every role origin of a domain and loads the operator', () => {
    const s = hubSite('http://hub.venue.test:8765')!;
    expect(s.domain).toBe('venue.test');
    expect(s.operator).toBe('http://op.venue.test:8765/');
    expect(s.origins).toContain('http://out6.venue.test:8765');
    expect(s.origins).toContain('http://stage.venue.test:8765');
    expect(s.origins).toHaveLength(10);
  });
  it('is one origin in path mode', () => {
    const s = hubSite('192.168.1.20:8765')!;
    expect(s.domain).toBe('');
    expect(s.origins).toEqual(['http://192.168.1.20:8765']);
  });
});

describe('isHubUrl', () => {
  const s = hubSite('https://op.venue.example');
  it('accepts the hub and nothing else', () => {
    expect(isHubUrl('https://out1.venue.example/?output=a&token=b', s)).toBe(true);
    expect(isHubUrl('https://op.venue.example.evil.test/', s)).toBe(false);
    expect(isHubUrl('http://op.venue.example/', s)).toBe(false);
    expect(isHubUrl('https://other.venue.example/', s)).toBe(false);
    expect(isHubUrl('about:blank', s)).toBe(false);
    expect(isHubUrl('https://op.venue.example/', null)).toBe(false);
  });
});

describe('startupSwitches', () => {
  it('needs nothing for HTTPS or loopback', () => {
    expect(startupSwitches({ hub: 'https://op.venue.example' })).toEqual({});
    expect(startupSwitches({ hub: 'http://op.localhost:8765' })).toEqual({});
    expect(startupSwitches(null)).toEqual({});
  });
  it('treats a plain-HTTP LAN hub as secure and maps its names to the IP', () => {
    const sw = startupSwitches({ hub: 'http://op.venue.test:8765', ip: '192.168.1.20' });
    expect(sw['unsafely-treat-insecure-origin-as-secure']).toContain('http://out1.venue.test:8765');
    expect(sw['host-resolver-rules']).toBe('MAP venue.test 192.168.1.20, MAP *.venue.test 192.168.1.20');
  });
  it('ignores an IP that is not one (it would be read as resolver rules)', () => {
    expect(startupSwitches({ hub: 'https://op.venue.example', ip: '1.2.3.4, MAP * 6.6.6.6' })).toEqual({});
  });
});

describe('parseFeatures', () => {
  it('reads the operator window features', () => {
    expect(parseFeatures('popup,fullscreen,left=1920,top=0,width=1920,height=1080')).toEqual({
      fullscreen: true,
      left: 1920,
      top: 0,
      width: 1920,
      height: 1080,
    });
    expect(parseFeatures('popup=yes,left=60,top=60,width=960,height=540,menubar=no').fullscreen).toBe(false);
    expect(parseFeatures('')).toEqual({ fullscreen: false });
    expect(parseFeatures('fullscreen=no').fullscreen).toBe(false);
  });
});

describe('connectPage', () => {
  it('has a way back only where a hub is in use, and the code of an error in small print', () => {
    expect(connectPage({})).not.toContain('Cancel');
    const html = connectPage({ hub: 'x', cancel: true, error: 'Could not reach x.', detail: 'ERR_X' });
    expect(html).toContain('name="cancel"');
    expect(html.indexOf('Connect</button>')).toBeLessThan(html.indexOf('Cancel</button>'));
    expect(html).toContain('<small>ERR_X</small>');
  });

  it('escapes what it echoes and has no script', () => {
    const html = connectPage({ hub: '"><script>alert(1)</script>', error: '<b>x</b>' });
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b>x</b>');
  });
});

describe('the question before a page is left', () => {
  it('keeps the window on Enter and on Escape, and lets it go only on Leave', () => {
    expect(LEAVE_QUESTION.buttons[LEAVE]).toBe('Leave');
    expect(LEAVE_QUESTION.defaultId).not.toBe(LEAVE);
    expect(LEAVE_QUESTION.cancelId).not.toBe(LEAVE);
  });
});

describe('screenWindow', () => {
  const d = { x: 1920, y: 0, width: 1920, height: 1080 };
  it('fills its display without a frame when there is another one', () => {
    expect(screenWindow(d, false)).toEqual({ ...d, frame: false, fullscreen: true });
  });
  it('on the only display it has a frame, and a smaller window to go back to', () => {
    expect(screenWindow({ ...d, x: 0 }, true)).toEqual({
      x: 480,
      y: 270,
      width: 960,
      height: 540,
      frame: true,
      fullscreen: true,
    });
    const laptop = screenWindow({ x: 0, y: 0, width: 1280, height: 720 }, true);
    expect(laptop.width).toBeLessThan(1280);
    expect(laptop.height).toBeLessThan(720);
  });
});
