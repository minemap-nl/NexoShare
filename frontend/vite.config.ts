import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Dev: start de backend apart (standaard poort 3001, zie backend/src/index.ts). Zonder draaiende API
// geeft Vite ECONNREFUSED op /api en /site.webmanifest — dat is verwacht gedrag.
// Optioneel: VITE_PROXY_TARGET=http://127.0.0.1:3001 in frontend/.env.local
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxyTarget = env.VITE_PROXY_TARGET || 'http://127.0.0.1:3001'

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@nexoshare/shared': path.resolve(__dirname, '../shared/src/index.ts'),
      },
    },
    // @silurus/ooxml ships real .wasm via new URL(..., import.meta.url). Vite 7+
    // dep optimizer can break that path in dev — exclude so assets resolve correctly.
    optimizeDeps: {
      exclude: ['@silurus/ooxml'],
    },
    server: {
      fs: {
        // Allow serving the sibling ../shared workspace package in dev.
        allow: [path.resolve(__dirname, '..')],
      },
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
          secure: false,
        },
        '/site.webmanifest': {
          target: proxyTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
    build: {
      // Keep Office/archive engines in named chunks for size measurement & lazy loading.
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('@silurus/ooxml')) return 'preview-silurus';
            if (id.includes('docx-preview')) return 'preview-docx-preview';
            if (id.includes('node_modules/xlsx')) return 'preview-xlsx';
            if (id.includes('node_modules/jszip')) return 'preview-jszip';
            if (id.includes('node_modules/@aiden0z/pptx-renderer')) return 'preview-pptx-renderer';
            return undefined;
          },
        },
      },
    },
  }
})
