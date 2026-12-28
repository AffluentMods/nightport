// The app's own guide (electron/shared/guide.ts), printed here word for word: what Help in Nightport
// says and what this site says can't drift apart.
import { GUIDE } from '../../../electron/shared/guide.ts';

/** @param {string} s */
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A sentence of the guide as HTML: **label** in bold, `command` as code. Nothing else is markup. */
export const words = (/** @type {string} */ s) =>
	escape(s)
		.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
		.replace(/`([^`]+)`/g, '<code>$1</code>');

export { GUIDE };
export const guideHref = (/** @type {string} */ id) => `/docs/guide/${id}`;
