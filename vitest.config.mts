import { defineConfig } from 'vitest/config';
import { LAYER_ALIAS, PAGE_ALIAS } from './edition.config';

export default defineConfig({
  resolve: { alias: { ...LAYER_ALIAS, ...PAGE_ALIAS } },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // Stylesheets are read as they are (the browser extension ships one): vitest empties them otherwise.
    css: true,
    // On a PC busy with builds a test can take many times as long. One cut off half way goes on in the
    // background and spoils the ones after it.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
