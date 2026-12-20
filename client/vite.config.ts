import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'EuroMap Topo – Szlaki i Nachylenie',
        short_name: 'EuroMap',
        description: 'Offline mapa turystyczna Europy z analizą nachylenia tras',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'any',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        navigateFallback: 'index.html',
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5 MiB
        runtimeCaching: [
      {
       urlPattern: /\/fonts\/.+\.pbf(\?.*)?$/i,
       handler: 'CacheFirst',
        options: {
        cacheName: 'euromap-fonts-v1',
        expiration: {
          maxEntries: 500,
          maxAgeSeconds: 60 * 60 * 24 * 365,
        },
        cacheableResponse: {
          statuses: [0, 200],
        },
      },
    },
  ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/maps': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/tiles': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/fonts': 'http://localhost:3001',
    },
  },
});
