import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

// Component tests of the teacher app (#1512, epic #1501), with Testing Library
// on happy-dom. Built on vite.config.js, so tests resolve the same aliases
// (`@ethicapp/shared`, `@ethicapp/common`, `@ethicapp/teacher-locales`,
// `@ethicapp/teacher-helpers`, the helpers' package shims) and the same React
// plugin as the app. The `ethicapp` image's teacher-app-test stage runs them
// (`npm test`), and a failure stops the image build.

// Packages that tests of frontend-shared/ import. No node_modules sits above
// that folder, so these resolve from this app, as the shared peer
// dependencies already do (vite.config.js `resolve.dedupe`).
const TEST_PACKAGES = [
  'react-dom',
  'vitest',
  '@testing-library/jest-dom',
  '@testing-library/react',
  '@testing-library/user-event'
];

export default mergeConfig(
  viteConfig,
  defineConfig({
    resolve: {
      dedupe: TEST_PACKAGES
    },
    test: {
      environment: 'happy-dom',
      // The app's tests, and the `*.test.{js,jsx}` tests of frontend-shared/,
      // among them the rich text editor's (#1550), whose only user is this
      // app since the AngularJS editor went (#1561). The other shared
      // `*.node-test.mjs` files stay on the Node test runner, run by
      // ethicapp-student/frontend.
      include: ['src/**/*.test.{js,jsx}', '../../frontend-shared/**/*.test.{js,jsx}'],
      setupFiles: ['./src/test/setup.js'],
      // Tests import describe, it, expect and vi from 'vitest'.
      globals: false
    }
  })
);
