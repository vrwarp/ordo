/**
 * 0.16.0 HD-6: retiring pptx-preview (design/27 M8 exit) was gated on the fidelity measurement (met in deepen 2);
 * PPTX_PREVIEW_RETIRED ships on in 0.16.0 (owner 2026-12-21T08:40Z, switch only). Retired, a 'pptx-preview' request is
 * still accepted (old clients) and imports natively; off (injected), it imports with pptx-preview, as 0.15.0. Stored
 * presentations naming 'pptx-preview' validate whatever the switch (`PptxRenderer` keeps the value forever).
 */
import { readFileSync } from 'node:fs';
import { Presentation, PptxRenderer } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { loadConfig, pptxPreviewRetiredConfig } from '../src/config.ts';
import { documentImportForm, PPTX_PREVIEW_RETIRED } from '../src/documentImport.ts';

describe('pptx-preview retirement (HD-6)', () => {
  it('as the switch is (on in 0.16.0): retired; off (injected) keeps pptx-preview', () => {
    expect(PPTX_PREVIEW_RETIRED).toBe(true);
    expect(documentImportForm({ renderer: 'pptx-preview' }).renderer).toBe('native');
    expect(documentImportForm({ renderer: 'pptx-preview' }, false).renderer).toBe('pptx-preview');
    expect(documentImportForm({ renderer: 'libreoffice' }, false).renderer).toBe('libreoffice');
  });
  it('ORDO_PPTX_PREVIEW_RETIRED=on|off overrides the build constant for one hub; anything else leaves it', () => {
    expect(pptxPreviewRetiredConfig('on')).toEqual({ pptxPreviewRetired: true });
    expect(pptxPreviewRetiredConfig('off')).toEqual({ pptxPreviewRetired: false });
    expect(pptxPreviewRetiredConfig(undefined)).toEqual({});
    expect(pptxPreviewRetiredConfig('yes')).toEqual({});
    expect(loadConfig({ ORDO_PPTX_PREVIEW_RETIRED: 'off' }).pptxPreviewRetired).toBe(false);
    expect(loadConfig({}).pptxPreviewRetired).toBeUndefined();
  });
  it('retired: accepted, imported natively; other renderers unchanged', () => {
    expect(documentImportForm({ renderer: 'pptx-preview' }, true).renderer).toBe('native');
    expect(documentImportForm({ renderer: 'libreoffice' }, true).renderer).toBe('libreoffice');
    expect(documentImportForm({}, true).renderer).toBe('native');
  });
  it("the stored enum keeps 'pptx-preview' (a stored presentation still validates)", () => {
    expect(PptxRenderer.options).toContain('pptx-preview');
    const p = {
      id: 'p',
      rev: 1,
      title: 'Old',
      kind: 'slides',
      meta: { tags: [] },
      sections: [],
      arrangements: [],
      archived: false,
      source: { kind: 'pptx', fileId: 'f'.repeat(64), renderer: 'pptx-preview' },
    };
    const r = Presentation.safeParse(p);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });
  it('the pptx-preview dependency is still present (switch only: deleting it needs the owner’s sign-off)', () => {
    const pkg = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    expect(pkg('../package.json')).toMatch(/pptx-preview/);
  });
});
