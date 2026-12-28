// Stands in for ssh in tests: whatever repository git asks GitHub for, it gets the bare one in FAKE_BARE.
const { spawnSync } = require('node:child_process');
const asked = process.argv[process.argv.length - 1];
const service = /^'?(git-(?:receive|upload)-pack)/.exec(asked);
if (!service) process.exit(1);
const r = spawnSync('git', [service[1].slice(4), process.env.FAKE_BARE], { stdio: 'inherit' });
process.exit(r.status ?? 1);
