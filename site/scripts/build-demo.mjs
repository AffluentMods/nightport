// The live demo for this site: built from the app's own source (../demo), then put in static/demo, which is not in
// git. `npm run build` and `npm run deploy` start here, so the demo is always as new as the code beside it.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..', '..');
const built = path.join(root, 'demo', 'dist');
const place = path.join(import.meta.dirname, '..', 'static', 'demo');
const stop = (why) => {
	console.error(`[demo] ${why}`);
	process.exit(1);
};

// The old one goes first: whatever fails below, a build never goes on with a demo of another day.
rmSync(place, { recursive: true, force: true });
rmSync(built, { recursive: true, force: true });
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(vite)) stop("The demo is built with the app's own packages. Run `npm ci` in the folder above site, then build again.");
const run = spawnSync(process.execPath, [vite, 'build', '-c', 'vite.demo.config.mts', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
if (run.status !== 0 || !existsSync(path.join(built, 'index.html'))) stop('The demo did not build, so the site is not built either. The reason is above.');
cpSync(built, place, { recursive: true });
console.log('[demo] built and copied to static/demo');
