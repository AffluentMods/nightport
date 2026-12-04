import { defineConfig } from 'vitest/config';
import { LAYER_ALIAS, PAGE_ALIAS } from './edition.config';

export default defineConfig({
  resolve: { alias: { ...LAYER_ALIAS, ...PAGE_ALIAS } },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
