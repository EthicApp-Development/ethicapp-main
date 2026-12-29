// Runs before each test file (vitest.config.js `setupFiles`). Registers the
// jest-dom matchers (`toBeInTheDocument`, `toHaveAttribute`, ...) on Vitest's
// `expect`, and unmounts what Testing Library rendered after each test: with
// `globals: false`, Testing Library cannot register that cleanup by itself.
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});
