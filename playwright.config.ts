import { defineConfig } from '@playwright/test';

// End-to-end tests drive the built (unpackaged) app with a throwaway data folder.
// `npm run test:e2e` packages first, which also produces the .vite build these tests launch.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: 'list',
});
