import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Turnera · Mi turno',
        short_name: 'Turnera',
        description: 'Seguí tu turno y sabé cuándo te toca, sin hacer fila.',
        lang: 'es-AR',
        start_url: '/',
        display: 'standalone',
        background_color: '#f4f6f4',
        theme_color: '#0f766e',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        runtimeCaching: [
          {
            // Patient status must be fresh: network first, fall back to the
            // last known answer only while offline.
            urlPattern: /\/p\/.*/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'turnera-patient',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
        ],
      },
    }),
  ],
  server: { port: 5174, host: true },
  build: { target: 'es2022' },
});
