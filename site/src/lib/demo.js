/**
 * The live demo: the app's own page on a made-up project, as static files in static/demo (scripts/build-demo.mjs).
 * A build without them fails; only `npm run dev` can lack them, and then no page offers the demo.
 */
export const HAS_DEMO = __NIGHTPORT_DEMO__;
export const DEMO_URL = '/demo/';
