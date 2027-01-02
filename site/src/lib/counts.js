/** What comes with Nightport, counted in its source at build time (scripts/counts.mjs). Never write these as a number. */
export const COUNTS = __NIGHTPORT_COUNTS__;
/** @param {string} text Words with {guides} or {skills} in them. */
export const counted = (text) => text.replace(/\{(guides|skills)\}/g, (_, what) => String(COUNTS[/** @type {'guides' | 'skills'} */ (what)]));
