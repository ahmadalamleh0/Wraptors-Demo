// The CMS admin: a separate app, built after the public site into dist/admin/
// and served at /admin/ (see scripts/cms-postbuild.mjs for the rewrite).
//
// Deliberately NOT included: the PWA / service worker, Google Analytics, the
// preview-robots plugin. The admin has its own static noindex. Its files are
// written after the public build, so the public service worker's precache list
// never contains them.
//
//   npm run admin:dev     http://localhost:5175/admin/
//   npm run build         builds it with everything else
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { responsiveSrcset } from './vite.config.js'

const r = (p) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: r('./admin'),
  base: '/admin/',
  envDir: r('.'),
  publicDir: false,
  plugins: [responsiveSrcset, react()],
  resolve: {
    alias: {
      framer: r('./src/lib/framer-shim.js'),
    },
  },
  server: {
    port: 5175,
    strictPort: true,
    fs: { allow: [r('.')] },
    // Local testing: the Netlify functions run in supabase/tests/local-netlify.mjs.
    proxy: { '/api': 'http://localhost:54998' },
  },
  build: {
    outDir: r('./dist/admin'),
    emptyOutDir: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        main: r('./admin/index.html'),
        preview: r('./admin/preview.html'),
      },
    },
  },
})
