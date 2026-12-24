import { defineConfig } from '@playwright/test';

// The perf harness (tests/perf): one long run against a built app, NP_APP_DIR picks which build.
export default defineConfig({
  testDir: 'tests/perf',
  timeout: 900_000,
  workers: 1,
  reporter: 'list',
});
