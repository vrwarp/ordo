import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { BAND_NAME } from '../../packages/domain/src/bandName.ts';
import { swSource } from './src/sw.ts';

const PUBLIC = ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

/** The page's name in one place, its manifest, and a service worker that keeps every built file. */
function page(): Plugin {
  return {
    name: 'ordo-band-page',
    enforce: 'post',
    transformIndexHtml: (html) => html.replaceAll('%BAND%', BAND_NAME),
    generateBundle(_o, bundle) {
      const manifest = {
        name: BAND_NAME,
        short_name: BAND_NAME,
        description: 'The charts of the band.',
        // No `id`: one is read against the host, so './' here would be Booth's too. Without it, it is the start_url.
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#191b21',
        background_color: '#0e0f12',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      };
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(manifest) });
      const files = [...Object.keys(bundle), ...PUBLIC]
        .filter((f) => !f.endsWith('.map') && f !== 'sw.js' && !f.endsWith('.webmanifest'))
        .sort();
      if (!files.includes('index.html')) files.push('index.html');
      let h = 2166136261;
      const text =
        files.join('|') +
        Object.values(bundle)
          .map((b) => ('code' in b ? b.code.length : 0))
          .join();
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(files, (h >>> 0).toString(36)) });
    },
  };
}

export default defineConfig({
  base: './',
  define: { __ORDO_DEMO__: JSON.stringify(process.env.ORDO_DEMO === '1') },
  plugins: [react(), page()],
  build: { target: 'es2022', sourcemap: true },
  server: { proxy: { '/api': { target: 'http://localhost:8080', changeOrigin: false } } },
});
