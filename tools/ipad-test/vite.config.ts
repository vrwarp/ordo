import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { swSource } from './src/sw.ts';

/** What the PDF reader loads by itself: decoders for scans, fonts a PDF does not bring, and tables for Chinese. */
const PDF_PARTS = ['wasm', 'standard_fonts', 'cmaps'];
function pdfParts(): Plugin {
  return {
    name: 'ipad-test-pdf-parts',
    apply: 'build',
    generateBundle() {
      const dir = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
      for (const part of PDF_PARTS)
        for (const f of readdirSync(join(dir, part)))
          this.emitFile({
            type: 'asset',
            fileName: `pdf/${part}/${f}`,
            source: readFileSync(join(dir, part, f)),
          });
    },
  };
}

/** sw.js with every built file but the tables for Chinese, so that the page opens without a network. */
function serviceWorker(): Plugin {
  return {
    name: 'ipad-test-sw',
    apply: 'build',
    enforce: 'post',
    generateBundle(_opts, bundle) {
      const files = [
        ...Object.keys(bundle).filter((f) => !f.endsWith('.map') && !f.startsWith('pdf/cmaps/')),
        ...readdirSync(new URL('./public', import.meta.url)).filter((f) => f !== 'probe.txt'),
      ].sort();
      if (!files.includes('index.html')) files.push('index.html');
      let h = 2166136261;
      for (const c of files.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(files, (h >>> 0).toString(36)) });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), pdfParts(), serviceWorker()],
  // The PDF reader's worker is large and only loaded by its own test.
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 3000 },
});
