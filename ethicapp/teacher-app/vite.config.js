import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';
import nginxStaticAssets from './vite/nginx-static-assets.js';
import { SHARED_ALIASES, SHARED_PEER_DEPENDENCIES } from '../../frontend-shared/tooling/shared-config.mjs';

// The teacher app (#1507, epic #1501). The ethicapp backend serves the build
// under /teacher/ (backend/controllers/teacher-app.js); in development the
// ethicapp container runs this dev server (entrypoint.sh) and NGINX proxies
// /teacher/ to it (nginx/conf.d/dev.conf), WebSocket upgrade included for HMR.

// The teacher translation catalogs, shared with the AngularJS app during the
// migration (epic #1501, #1509): ethicapp/frontend/assets/locales/.
export const TEACHER_LOCALES_DIR = fileURLToPath(new URL('../frontend/assets/locales', import.meta.url));

// The AngularJS app's Font Awesome, whose icons the teacher shell shares
// (#1511): src/main.jsx imports its stylesheets, and Vite bundles them with
// their fonts.
export const TEACHER_FONTAWESOME_DIR = fileURLToPath(new URL('../frontend/assets/fontawesome', import.meta.url));

// The AngularJS app's plain helpers, which the React dashboard reuses until
// the AngularJS dashboard is removed (#1526, epic #1502):
// ethicapp/frontend/assets/js/helpers/.
export const TEACHER_HELPERS_DIR = fileURLToPath(new URL('../frontend/assets/js/helpers', import.meta.url));

// The common modules as the helpers import them, by a relative path from
// their own folder. In the repository it is the folder of `@ethicapp/common`;
// the image's build stage and the development container place it at
// ethicapp/common/modules again, relative to the helpers.
export const TEACHER_HELPERS_COMMON_DIR = fileURLToPath(new URL('../common/modules', import.meta.url));

// Import aliases: the shared frontend code (#1508), the teacher catalogs,
// Font Awesome and the AngularJS helpers.
export const TEACHER_APP_ALIASES = Object.freeze({
  ...SHARED_ALIASES,
  '@ethicapp/teacher-locales': TEACHER_LOCALES_DIR,
  '@ethicapp/teacher-fontawesome': TEACHER_FONTAWESOME_DIR,
  '@ethicapp/teacher-helpers': TEACHER_HELPERS_DIR
});

// Packages the helpers import that the teacher app does not install, each
// replaced by a module of the app that does what the helpers use of it.
// dashboard-data-joiners.js groups rows with `linq`; the AngularJS app
// installs it, and the shim covers its `from(...).groupBy(...).toArray()`.
// Drop an entry when its helper no longer imports the package.
export const HELPER_PACKAGE_SHIMS = Object.freeze({
  linq: fileURLToPath(new URL('./src/dashboard/state/linqShim.js', import.meta.url))
});

export default defineConfig({
  // The shared logo, favicons, manifest and font from nginx/static, under
  // `vite` and `vite preview` only (#999).
  plugins: [react(), nginxStaticAssets()],
  base: '/teacher/',
  resolve: {
    // `@ethicapp/shared/...`, `@ethicapp/common/...`,
    // `@ethicapp/teacher-locales/...`, `@ethicapp/teacher-fontawesome/...`
    // and `@ethicapp/teacher-helpers/...`, plus the helpers' package shims.
    // Bare imports of shared files resolve from this app, so the bundle holds
    // a single React and markdown-it.
    alias: { ...TEACHER_APP_ALIASES, ...HELPER_PACKAGE_SHIMS },
    dedupe: Object.keys(SHARED_PEER_DEPENDENCIES)
  },
  server: {
    host: '0.0.0.0',
    port: 5176,
    strictPort: true,
    fs: {
      // The dev server serves files outside this app only from these folders.
      allow: [
        searchForWorkspaceRoot(process.cwd()),
        ...Object.values(TEACHER_APP_ALIASES),
        TEACHER_HELPERS_COMMON_DIR
      ]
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
