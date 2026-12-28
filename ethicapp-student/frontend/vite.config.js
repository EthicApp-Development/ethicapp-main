import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';
import nginxStaticAssets from './vite/nginx-static-assets.js';
import { SHARED_ALIASES, SHARED_PEER_DEPENDENCIES } from '../../frontend-shared/tooling/shared-config.mjs';

export default defineConfig({
  // The shared logo, favicons, manifest and font from nginx/static, under
  // `vite` and `vite preview` only (#999).
  plugins: [react(), nginxStaticAssets()],
  base: '/student/',
  resolve: {
    // Shared frontend code (#1508): `@ethicapp/shared/...` and
    // `@ethicapp/common/...`. Their bare imports resolve from this app, so
    // the bundle holds a single React and a single markdown-it.
    alias: SHARED_ALIASES,
    dedupe: Object.keys(SHARED_PEER_DEPENDENCIES)
  },
  server: {
    host: '0.0.0.0',
    port: 5174,
    strictPort: true,
    fs: {
      // The dev server serves files outside this app only from these folders.
      allow: [searchForWorkspaceRoot(process.cwd()), ...Object.values(SHARED_ALIASES)]
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
