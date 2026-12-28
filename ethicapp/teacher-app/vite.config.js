import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import nginxStaticAssets from './vite/nginx-static-assets.js';

// The teacher app (#1507, epic #1501). The ethicapp backend serves the build
// under /teacher/ (backend/controllers/teacher-app.js); in development the
// ethicapp container runs this dev server (entrypoint.sh) and NGINX proxies
// /teacher/ to it (nginx/conf.d/dev.conf), WebSocket upgrade included for HMR.

export default defineConfig({
  // The shared logo, favicons, manifest and font from nginx/static, under
  // `vite` and `vite preview` only (#999).
  plugins: [react(), nginxStaticAssets()],
  base: '/teacher/',
  server: {
    host: '0.0.0.0',
    port: 5176,
    strictPort: true
  },
  preview: {
    host: '0.0.0.0',
    port: 4176,
    strictPort: true
  },
  css: {
    preprocessorOptions: {
      scss: {
        // Bootstrap 5.3's Sass still uses @import and global functions that
        // Dart Sass deprecates; only warnings from our own files are shown.
        quietDeps: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
