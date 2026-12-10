import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { EDITION_PLUGINS, PAGE_ALIAS } from './edition.config';

// https://vitejs.dev/config
export default defineConfig({
  plugins: [...EDITION_PLUGINS, react()],
  // The real model logos only in the private edition (edition.config.ts).
  resolve: { alias: PAGE_ALIAS },
});
