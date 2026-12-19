/**
 * 0.16.0 HD-6: retiring pptx-preview (design/27 M8 exit) is gated on the fidelity measurement; until then
 * PPTX_PREVIEW_RETIRED is off and a 'pptx-preview' request imports with pptx-preview, as 0.15.0. Retired (injected), the
 * request is still accepted (old clients) and imports natively. Stored presentations naming 'pptx-preview' validate
 * whatever the switch (`PptxRenderer` keeps the value forever).
 */
import { readFileSync } from 'node:fs';
import { Presentation, PptxRenderer } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { documentImportForm, PPTX_PREVIEW_RETIRED } from '../src/routes.ts';

describe('pptx-preview retirement (HD-6)', () => {
  it('as the switch is: off keeps pptx-preview', () => {
    expect(documentImportForm({ renderer: 'pptx-preview' }).renderer).toBe(
      PPTX_PREVIEW_RETIRED ? 'native' : 'pptx-preview',
    );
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
  it('the pptx-preview dependency is still present while not retired (nothing deleted in the draft)', () => {
    const pkg = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    expect(pkg('../package.json')).toMatch(/pptx-preview/);
  });
});
