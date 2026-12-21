import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  const isCapacitorBuild =
    process.env.CAPACITOR_BUILD === 'true' ||
    process.argv.some((arg) => arg === '--base=./' || arg === '--base=.');

  const pwaPlugins = isCapacitorBuild
    ? [
        {
          name: 'capacitor-pwa-register-stub',
          resolveId(id: string) {
            if (id === 'virtual:pwa-register') {
              return '\0virtual:pwa-register-stub';
            }
            return null;
          },
          load(id: string) {
            if (id === '\0virtual:pwa-register-stub') {
              return 'export function registerSW() { return function updateSW() { return Promise.resolve(); }; }';
            }
            return null;
          },
        },
      ]
    : [
        VitePWA({
          registerType: 'autoUpdate',
          injectRegister: false,
          includeManifestIcons: false,
          base: '/smart-mofaser-web/',
          scope: '/smart-mofaser-web/',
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
            globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
            maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
            skipWaiting: true,
            clientsClaim: true,
            cleanupOutdatedCaches: true,
            navigateFallback: '/smart-mofaser-web/index.html',
            navigateFallbackDenylist: [/^\/api\//],
            runtimeCaching: [
              {
                urlPattern: /\/audio\/.*\.mp3$/i,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'adhan-audio-cache',
                  expiration: {
                    maxEntries: 20,
                    maxAgeSeconds: 60 * 60 * 24 * 365,
                  },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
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
    ];

  return {
    base: isCapacitorBuild ? './' : '/smart-mofaser-web/',
    plugins: [
      react(),
      tailwindcss(),
      ...pwaPlugins,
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
