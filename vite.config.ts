import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'テック部 会計',
        short_name: '部の会計',
        description: '部費・援助金の申請と精算',
        lang: 'ja',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#1d2bd8',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // OCR・PDFの大きなファイルは必要なときだけ取りに行く
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        globIgnores: ['**/pdf.worker*', '**/pdf-*.js', 'ocr/**'],
        // OCRの本体と言語データは初回に使ったときだけ取得し、以後は端末に保存して使う
        runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.startsWith('/ocr/'), handler: 'CacheFirst', options: { cacheName: 'ocr-assets', expiration: { maxEntries: 20 } } }],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/auth/],
      },
    }),
  ],
})
