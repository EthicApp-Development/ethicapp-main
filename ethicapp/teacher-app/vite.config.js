import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';
import nginxStaticAssets from './vite/nginx-static-assets.js';
import {
  RICH_TEXT_EDITOR_PEER_DEPENDENCIES,
  SHARED_ALIASES,
  SHARED_PEER_DEPENDENCIES
} from '../../frontend-shared/tooling/shared-config.mjs';

// The teacher app (#1507, epic #1501). The ethicapp backend serves the build
// under /teacher/ (backend/controllers/teacher-app.js); in development the
// ethicapp container runs this dev server (entrypoint.sh) and NGINX proxies
// /teacher/ to it (nginx/conf.d/dev.conf), WebSocket upgrade included for HMR.

// The teacher translation catalogs (#1509): ethicapp/frontend/assets/locales/,
// which the AngularJS shell at /home also reads until epic #1506 retires it.
export const TEACHER_LOCALES_DIR = fileURLToPath(new URL('../frontend/assets/locales', import.meta.url));

// Font Awesome, from ethicapp/frontend/assets/fontawesome/ (#1511):
// src/main.jsx imports its stylesheets, and Vite bundles them with their
// fonts.
export const TEACHER_FONTAWESOME_DIR = fileURLToPath(new URL('../frontend/assets/fontawesome', import.meta.url));

// Import aliases: the shared frontend code (#1508), the teacher catalogs and
// Font Awesome.
export const TEACHER_APP_ALIASES = Object.freeze({
  ...SHARED_ALIASES,
  '@ethicapp/teacher-locales': TEACHER_LOCALES_DIR,
  '@ethicapp/teacher-fontawesome': TEACHER_FONTAWESOME_DIR
});

export default defineConfig({
  // The shared logo, favicons, manifest and font from nginx/static, under
  // `vite` and `vite preview` only (#999).
  plugins: [react(), nginxStaticAssets()],
  base: '/teacher/',
  resolve: {
    // `@ethicapp/shared/...`, `@ethicapp/common/...`,
    // `@ethicapp/teacher-locales/...` and `@ethicapp/teacher-fontawesome/...`.
    // Bare imports of shared files resolve from this app, so the bundle holds
    // a single React, markdown-it and ProseMirror (the rich text editor, #1550).
    alias: TEACHER_APP_ALIASES,
    dedupe: [...Object.keys(SHARED_PEER_DEPENDENCIES), ...Object.keys(RICH_TEXT_EDITOR_PEER_DEPENDENCIES)]
  },
  server: {
    host: '0.0.0.0',
    port: 5176,
    strictPort: true,
    fs: {
      // The dev server serves files outside this app only from these folders.
      allow: [searchForWorkspaceRoot(process.cwd()), ...Object.values(TEACHER_APP_ALIASES)]
    }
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
