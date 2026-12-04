// The public edition draws every model with Nightport's own plain marks (src/components/Icon.tsx):
// no vendor logos. The private edition's real marks are src/private/vendorLogos.tsx, picked by the
// '#vendor-logos' alias when the page is bundled (edition.config.ts).
import type { ReactElement } from 'react';

export type VendorLogos = Partial<Record<'claude' | 'codex' | 'gemini', ReactElement>>;

export const VENDOR_LOGOS: VendorLogos = {};
