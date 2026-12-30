// Stands in for a game engine in tests: node fake-engine.mjs <check> <game folder> <report file> [filter] [what the
// engine itself would hear]. What it says is
// Unreal's. A file BROKEN in the game's Source folder makes it not compile, SLOW makes it take its time. A file
// SUITE has its tests, a name and a state on each line, and the filter picks from those as Unreal's does.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [check, dir, report, filter = '', ...heard] = process.argv.slice(2);
const source = path.join(dir, 'Source', 'Probe');
const has = (name) => existsSync(path.join(source, name));
if (has('SLOW')) await new Promise((r) => setTimeout(r, 60_000));
if (check === 'compile') {
  if (has('BROKEN')) {
    console.log(`${path.join(source, 'Player.cpp')}(12,5): error C2065: 'Stamina': undeclared identifier`);
    console.log('\nResult: Failed (OtherCompilationError)');
    process.exit(6);
  }
  console.log('\nResult: Succeeded');
} else if (check === 'blueprints') {
  const saved = path.join(dir, 'Saved');
  const list = existsSync(saved) && readdirSync(saved).find((f) => f.startsWith('NightportBlueprints-'));
  const assets = list ? readFileSync(path.join(saved, list), 'utf8').split('\n').filter(Boolean) : [];
  for (const a of assets) console.log(`LogCompileAllBlueprintsCommandlet: Display: Loading and Compiling: '${a}'...`);
  console.log('Compiling Completed with 0 errors and 0 warnings and 0 blueprints that failed to load.');
} else if (check === 'data') {
  console.log('LogContentValidation: Display: Starting to validate 3 assets (0 associated objects such as actors)');
  console.log('Execution of commandlet took:  2.55 seconds');
} else if (check === 'sizes') {
  const items = [
    { file: '/Game/Props/SM_Crate', triangles: 900, lods: 3, nanite: false },
    { file: '/Game/Props/T_Statue', width: 8192, height: 8192 },
  ];
  writeFileSync(report, JSON.stringify({ items, unread: 0 }));
} else if (report?.endsWith('.xml')) {
  // Unity's: its filter is read from its own command line, as its test framework 1.8 does it.
  const at = heard.indexOf('-testFilter');
  const given = at >= 0 && !heard[at + 1]?.startsWith('-') ? (heard[at + 1] ?? '') : '';
  const names = given.split(';').filter(Boolean);
  const tests = readFileSync(path.join(source, 'SUITE'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' '))
    .filter(([name]) => !names.length || names.some((n) => new RegExp(n).test(name)));
  const n = (state) => tests.filter((t) => t[1] === state).length;
  const result = { Success: 'Passed', Fail: 'Failed' };
  writeFileSync(
    report,
    `<test-run total="${tests.length}" passed="${n('Success')}" failed="${n('Fail')}" inconclusive="0" skipped="${n('Skipped')}">` +
      tests.map(([t, s]) => `<test-case fullname="${t}" result="${result[s] ?? s}"></test-case>`).join('') +
      '</test-run>',
  );
  if (n('Fail')) process.exit(2);
} else if (check === 'tests' && has('SUITE')) {
  const names = filter.toLowerCase().split('+').filter(Boolean);
  const tests = readFileSync(path.join(source, 'SUITE'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' '))
    .filter(([name]) => !names.length || names.some((n) => name.toLowerCase().includes(n.trim())))
    .map(([fullTestPath, state]) => ({ fullTestPath, state, entries: [] }));
  const n = (state) => tests.filter((t) => t.state === state).length;
  writeFileSync(
    report,
    JSON.stringify({ succeeded: n('Success'), failed: n('Fail'), notRun: n('NotRun'), inProcess: 0, tests }),
  );
  if (n('Fail')) process.exit(255);
} else if (check === 'tests') {
  const bad = has('FAILING');
  const tests = [{ fullTestPath: 'Probe.Math.Adds', state: 'Success', entries: [] }];
  if (bad)
    tests.push({
      fullTestPath: 'Probe.Player.StaminaEmpties',
      state: 'Fail',
      entries: [
        {
          event: { type: 'Error', message: "Expected 'stamina after a sprint' to be 0, but it was 35." },
          filename: path.join(source, 'ProbeTests.cpp'),
          lineNumber: 6,
        },
      ],
    });
  writeFileSync(report, `\uFEFF${JSON.stringify({ succeeded: 1, failed: bad ? 1 : 0, notRun: 0, tests })}`);
  if (bad) process.exit(255);
}
