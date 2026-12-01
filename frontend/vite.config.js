import { env } from 'node:process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  define: {
    'import.meta.env.VITE_VERCEL_ENV': JSON.stringify(env.VERCEL_ENV || ''),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['wedrings-favicon.svg', 'favicon.svg', 'icons.svg', 'Consent.doc'],
      manifest: {
        name: 'WedRings Marriage License Portal',
        short_name: 'WedRings',
        description: 'Marriage license application and appointment portal',
        theme_color: '#1d2440',
        background_color: '#f7f9f5',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/wedrings-favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,doc}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\/./],
        runtimeCaching: [
          {
            urlPattern: /^\/api\/./,
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  server: {
    host: '0.0.0.0',
    allowedHosts: ['.loca.lt'],
    hmr: false,
    proxy: {
      '/api': 'http://[::1]:5000',
    },
  },
})
