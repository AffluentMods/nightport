// scripts/predeploy-git.mjs
// Runs before `npm run deploy`. Refuses to deploy uncommitted code, so what goes live is always a
// commit. It doesn't push: pushing stays a separate step.
import { execSync } from 'node:child_process';

if (process.env.SKIP_GIT_CHECK === '1') {
	console.warn('[predeploy] git check skipped (SKIP_GIT_CHECK=1)');
	process.exit(0);
}
const run = (cmd) => execSync(cmd, { encoding: 'utf8' }).trim();

const dirty = run('git status --porcelain -- .');
if (dirty) {
	console.error('[predeploy] Uncommitted changes in site/. Commit first so what goes live is a commit:\n' + dirty);
	process.exit(1);
}
console.log(`[predeploy] deploying ${run('git rev-parse --short HEAD')}`);
