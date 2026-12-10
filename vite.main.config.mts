import { defineConfig } from 'vite';
import { EDITION, EDITION_PLUGINS, LAYER_ALIAS } from './edition.config';

// The Agent SDK stays out of the bundle: it locates its native Claude Code binary relative to its
// own package, so it is loaded from node_modules at runtime (packaging copies it, see forge.config.mts).
export default defineConfig({
  // The edition (electron/edition.ts) and its layer (electron/edition-layer.ts), picked together.
  define: {
    __NIGHTPORT_EDITION__: JSON.stringify(EDITION),
  },
  plugins: EDITION_PLUGINS,
  resolve: { alias: LAYER_ALIAS },
  build: {
    rollupOptions: {
      // node:sqlite is built in, but Node 22 doesn't list it among the built-ins, so name it here or a
      // build on Node 22 bundles it wrongly and the app has no database.
      external: ['@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk', 'node:sqlite'],
    },
  },
});
