import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const THEME_COLOR = '#0b1118';
const MAX_CACHE_FILE_BYTES = 12 * 1024 * 1024;

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  resolve: {
    // vtk.js (pulled in by cornerstone core) expects Node's `events` module.
    alias: { events: 'events' },
  },
  optimizeDeps: {
    // Loader resolves its worker via `new URL(..., import.meta.url)`; pre-bundling breaks that.
    exclude: ['@cornerstonejs/dicom-image-loader'],
    // Loader deps are CJS/wasm packages; pre-bundle them so dev-mode ESM imports resolve.
    include: [
      'dicom-parser',
      'loglevel',
      'pako',
      'uuid',
      'comlink',
      '@cornerstonejs/metadata',
      '@cornerstonejs/jpeg-lossless-decoder-js',
      '@cornerstonejs/codec-charls/decodewasmjs',
      '@cornerstonejs/codec-openjph/wasmjs',
      '@cornerstonejs/codec-libjpeg-turbo-8bit/decodewasmjs',
      '@cornerstonejs/codec-libjxl/decodewasmjs',
      '@cornerstonejs/codec-openjpeg/decodewasmjs',
    ],
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 6000,
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'DICOM Viewer',
        short_name: 'DICOM',
        description: 'Τοπικός προβολέας DICOM (CT/MR)',
        lang: 'el',
        display: 'standalone',
        orientation: 'any',
        background_color: '#000000',
        theme_color: THEME_COLOR,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,wasm}'],
        maximumFileSizeToCacheInBytes: MAX_CACHE_FILE_BYTES,
      },
    }),
  ],
});
