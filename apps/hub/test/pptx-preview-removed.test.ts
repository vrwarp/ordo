/**
 * pptx-preview, the picture renderer before the native import, is gone. An old client's 'pptx-preview' request is still
 * accepted and imports natively, and stored presentations naming it still validate (`PptxRenderer` keeps the value
 * forever).
 */
import { Presentation, PptxRenderer } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { documentImportForm } from '../src/documentImport.ts';

describe('pptx-preview, removed', () => {
  it("accepts an old client's request and imports natively; the other renderers are as asked", () => {
    expect(documentImportForm({ renderer: 'pptx-preview' }).renderer).toBe('native');
    expect(documentImportForm({ renderer: 'libreoffice' }).renderer).toBe('libreoffice');
    expect(documentImportForm({}).renderer).toBe('native');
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
});
