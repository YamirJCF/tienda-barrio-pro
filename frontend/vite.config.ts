import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    server: {
      port: 3002,
      host: '0.0.0.0',
    },
    plugins: [
      vue(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'masked-icon.svg'],
        manifest: {
          name: 'Tienda de Barrio Pro',
          short_name: 'TiendaPro',
          description: 'Punto de Venta Profesional para Tiendas de Barrio',
          theme_color: '#ffffff',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'portrait',
          icons: [
            {
              src: 'web-app-manifest-192x192.png',
              sizes: '192x192',
              type: 'image/png'
            },
            {
              src: 'web-app-manifest-512x512.png',
              sizes: '512x512',
              type: 'image/png'
            }
          ]
        },
        workbox: {
          navigateFallback: 'index.html',
          runtimeCaching: [
            {
              // ⛔ PROHIBIDO CACHEAR API (Cloud): Datos críticos de negocio
              urlPattern: /^https:\/\/.*supabase\.co\/.*/,
              handler: 'NetworkOnly',
            },
            {
              // ⛔ PROHIBIDO CACHEAR API (Local Docker): Evita fallback NetworkFirst en preview
              urlPattern: /^http:\/\/(127\.0\.0\.1|localhost):54321\/.*/,
              handler: 'NetworkOnly',
            },
            {
              // Google Fonts (Stylesheets)
              urlPattern: /^https:\/\/.*googleapis\.com\/.*/,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts-stylesheets',
              },
            },
            {
              // Google Fonts (Archivos .woff2)
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 365 * 24 * 60 * 60, // 1 año
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Imágenes de productos y assets estáticos
              urlPattern: /.*\.(?:png|jpg|jpeg|svg|gif|webp)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'images',
                expiration: {
                  maxEntries: 100,
                  maxAgeSeconds: 30 * 24 * 60 * 60, // 30 días
                },
              },
            },
            {
              // Fallback para otros recursos
              urlPattern: /.*/,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'general-fallback',
              }
            }
          ]
        }
      })
    ],
    build: {
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('@supabase') || id.includes('supabase')) {
                return 'vendor-supabase';
              }
              if (id.includes('decimal.js')) {
                return 'vendor-decimal';
              }
              return 'vendor-core';
            }
          }
        }
      }
    },
    define: {
      // 🔒 SECURITY HARDENING (OT-001):
      // Removed process.env.GEMINI_API_KEY injection to prevent exposure in client bundle.
      // AI features must use Edge Functions.
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      }
    }
  };
});
