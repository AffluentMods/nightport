// Every page renders on the server or at build time and ships no client script:
// nothing runs in the visitor's browser. Pages that read latest.json opt out of
// prerendering on their own.
export const csr = false;
export const prerender = true;
export const trailingSlash = 'never';
