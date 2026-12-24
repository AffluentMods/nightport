import { defineConfig } from 'vite';
import { EDITION, EDITION_PLUGINS, LAYER_ALIAS, OFFICIAL_BUILD, RUNTIME_PACKAGES } from './edition.config';

// The runtime packages stay out of the bundle: they locate their native programs relative to their
// own folders, so they are loaded from node_modules at runtime (packaging copies them, see
// forge.config.mts and edition.config.ts).
export default defineConfig({
  // The edition (electron/edition.ts) and its layer (electron/edition-layer.ts), picked together.
  define: {
    __NIGHTPORT_EDITION__: JSON.stringify(EDITION),
    __NIGHTPORT_OFFICIAL__: JSON.stringify(OFFICIAL_BUILD),
  },
  plugins: EDITION_PLUGINS,
  resolve: { alias: LAYER_ALIAS },
  build: {
    rollupOptions: {
      // node:sqlite is built in, but Node 22 doesn't list it among the built-ins, so name it here or a
      // build on Node 22 bundles it wrongly and the app has no database.
      external: [...RUNTIME_PACKAGES, 'node:sqlite'],
    },
  },
});
