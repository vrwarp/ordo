import { describe, expect, it } from 'vitest';
import { jobsText } from '../src/lib/jobText.ts';

const job = (kind: string, progress = 0, over: Partial<Parameters<typeof jobsText>[0][number]> = {}) => ({
  kind,
  state: 'running' as const,
  progress,
  ...over,
});

describe('the status bar’s line about the hub’s jobs', () => {
  it('says what one job does and how far it is', () => {
    expect(jobsText([job('media', 0.4)])).toBe('Preparing a file (40%)');
    expect(jobsText([job('pptx-native', 0.25)])).toBe('Importing a file (25%)');
    expect(jobsText([job('font-google')])).toBe('Getting a font (0%)');
  });

  it('counts several', () => {
    expect(jobsText([job('media'), job('media')])).toBe('Preparing 2 files');
    expect(jobsText([job('font-match'), job('font-google')])).toBe('Getting 2 fonts');
    expect(jobsText([job('media'), job('document')])).toBe('Working on 2 files');
  });

  it('leaves out finished jobs and those held until the service ends', () => {
    expect(jobsText([job('media', 1, { state: 'done' }), job('media', 0, { waiting: 'service' })])).toBe(
      undefined,
    );
  });
});
