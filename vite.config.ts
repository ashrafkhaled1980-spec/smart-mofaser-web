import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    base: '/smart-mofaser-web/',
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
<<<<<<< HEAD
        injectRegister: false,
        includeManifestIcons: false,
        base: '/smart-mofaser-web/',
        scope: '/smart-mofaser-web/',
=======
        injectRegister: 'script',
        base: '/smart-mofaser-web/',
        scope: '/smart-mofaser-web/',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'fonts/UthmanicHafs1Ver18.woff2',
          'audio/adhan-makkah.mp3',
          'audio/adhan-madinah.mp3',
          'audio/adhan-egypt.mp3',
          'audio/reminder-fajr.mp3',
          'audio/reminder-sunrise.mp3',
          'audio/reminder-dhuhr.mp3',
          'audio/reminder-asr.mp3',
          'audio/reminder-maghrib.mp3',
          'audio/reminder-isha.mp3',
          'audio/reminder-salawat.mp3',
        ],
>>>>>>> 817620c (Stabilize Gradle SDK and repositories in build workflow)
        devOptions: {
          enabled: false,
        },
        manifest: {
          id: '/smart-mofaser-web/',
          start_url: '/smart-mofaser-web/',
          scope: '/smart-mofaser-web/',
          name: 'مؤذن ومصحف المفسر الذكي',
          short_name: 'المفسر الذكي',
          description:
            'تطبيق إسلامي متكامل يجمع المصحف الشريف مع البحث والتفسير والقراءة بدون نت، المؤذن ومواقيت الصلاة، القبلة والأذكار.',
          theme_color: '#14532D',
          background_color: '#FAF7F0',
          display: 'standalone',
          orientation: 'portrait',
          lang: 'ar',
          dir: 'rtl',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,mp3}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          navigateFallback: '/smart-mofaser-web/index.html',
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/api\/quran\/(page|surah)\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'quran-pages-api-cache',
                expiration: {
                  maxEntries: 720,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/api\.alquran\.cloud\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'alquran-cloud-cache',
                expiration: {
                  maxEntries: 800,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/api\.quran\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'quran-com-api-cache',
                expiration: {
                  maxEntries: 700,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/cdn\.islamic\.network\/quran\/audio\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'quran-audio-cdn-cache',
                expiration: {
                  maxEntries: 500,
                  maxAgeSeconds: 60 * 60 * 24 * 180,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      target: ['es2019', 'chrome75', 'safari13'],
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
