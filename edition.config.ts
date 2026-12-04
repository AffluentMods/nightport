// Which edition a build is, and which edition layer it uses (electron/edition-layer.ts). Public when
// NIGHTPORT_EDITION=public, or when there is no electron/private (the public repo has none).
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = import.meta.dirname;
const PRIVATE_LAYER = path.join(ROOT, 'electron', 'private', 'layer.ts');

export const EDITION: 'public' | 'private' =
  process.env.NIGHTPORT_EDITION === 'public' || !existsSync(PRIVATE_LAYER) ? 'public' : 'private';

export const LAYER_ALIAS = {
  '#edition-layer': EDITION === 'private' ? PRIVATE_LAYER : path.join(ROOT, 'electron', 'public-layer.ts'),
};

/** The page's side: the real model logos in the private edition, Nightport's plain marks otherwise. */
export const PAGE_ALIAS = {
  '#vendor-logos':
    EDITION === 'private' && existsSync(path.join(ROOT, 'src', 'private', 'vendorLogos.tsx'))
      ? path.join(ROOT, 'src', 'private', 'vendorLogos.tsx')
      : path.join(ROOT, 'src', 'vendorLogos.public.tsx'),
};
