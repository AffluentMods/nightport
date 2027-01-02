// The live demo on the website: the app's own page, built on a bridge that answers from memory (demo/).
//   npx vite build -c vite.demo.config.mts      writes demo/dist, a folder of static files
// Always the public edition, whatever else is in this checkout.
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error The site is plain JavaScript, without types.
import { cspDirectives } from './site/src/lib/csp.js';

process.env.NIGHTPORT_EDITION = 'public';
const { EDITION_PLUGINS, PAGE_ALIAS } = await import('./edition.config');

const ROOT = import.meta.dirname;

/** The site sends static files without a script rule, so the page carries the site's own rules itself. */
const { 'frame-ancestors': _headerOnly, ...RULES } = cspDirectives() as Record<string, string[]>;
const CSP = Object.entries(RULES)
  .map(([name, from]) => `${name} ${from.map((v) => (/^(self|none|unsafe-inline)$/.test(v) ? `'${v}'` : v)).join(' ')}`)
  .join('; ');
const sitesRules = {
  name: 'demo-site-rules',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'content-security-policy', content: CSP },
      injectTo: 'head-prepend' as const,
    },
  ],
};

export default defineConfig({
  root: path.join(ROOT, 'demo'),
  // Relative, so the folder works under any address on the site.
  base: './',
  publicDir: false,
  plugins: [...EDITION_PLUGINS, react(), sitesRules],
  resolve: { alias: PAGE_ALIAS },
  // No target of its own: an older one turns the app's oklch colors into lab, and its greys into reddish ones.
  build: { outDir: path.join(ROOT, 'demo', 'dist'), emptyOutDir: true, assetsInlineLimit: 0 },
});
