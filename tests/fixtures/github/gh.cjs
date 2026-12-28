// Stands in for GitHub's own program in tests. What it answers is in FAKE_GH_STATE (a JSON file); what it was
// asked goes to the same name with .calls at the end. The branch's commit is read from the bare repository.
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const file = process.env.FAKE_GH_STATE;
const state = JSON.parse(readFileSync(file, 'utf8'));
appendFileSync(`${file}.calls`, `${JSON.stringify(args)}\n`);
if (state.signedOut) {
  process.stderr.write('To get started with GitHub CLI, please run:  gh auth login\n');
  process.exit(4);
}
const value = (name) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
if (args[0] === 'api') {
  const r = spawnSync('git', ['--git-dir', process.env.FAKE_BARE, 'rev-parse', '--verify', '-q', value('ref')], {
    encoding: 'utf8',
  });
  const oid = r.stdout.trim();
  const repository = { ...state.repository, ref: oid ? { target: { oid } } : null };
  process.stdout.write(JSON.stringify({ data: { repository } }));
} else if (args[0] === 'pr' && args[1] === 'create') {
  state.repository.pullRequests.nodes = [{ ...state.next, title: value('--title'), isDraft: args.includes('--draft') }];
  writeFileSync(file, JSON.stringify(state));
  process.stdout.write(`${state.next.url}\n`);
} else if (args[0] === 'run') {
  process.stdout.write(state.log);
} else process.exit(1);
