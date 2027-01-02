// One after the other, and not as plain imports: the build may put parts of the app in a shared file, which would run
// before the demo's bridge is in place.
// The app's checker of shapes (zod) tries eval once to see if it may, which the site's rules refuse. Told not to.
Object.assign(globalThis, { __zod_globalConfig: { jitless: true } });
void import('./bridge/install').then(() => import('./start'));

export {};
