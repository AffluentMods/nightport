import { defineConfig } from '@playwright/test';

// End-to-end tests drive the built (unpackaged) app with a throwaway data folder.
// `npm run test:e2e` packages first, which also produces the .vite build these tests launch.
//
// NIGHTPORT_E2E_SLOW=3 gives every wait three times as long: for a PC that is busy with other work,
// where the app is right and only late.
const slow = Math.max(1, Number(process.env.NIGHTPORT_E2E_SLOW) || 1);

export default defineConfig({
  testDir: 'tests/e2e',
  // Temp files of a run go in a folder of its own, which goes with it.
  globalSetup: './tests/run-temp.ts',
  timeout: 60_000 * slow,
  expect: { timeout: 5_000 * slow },
  workers: 1,
  reporter: 'list',
});
