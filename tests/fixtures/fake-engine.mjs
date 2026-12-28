// Stands in for a game engine in tests: node fake-engine.mjs <check> <game folder> <report file>. What it says is
// Unreal's. A file BROKEN in the game's Source folder makes it not compile, SLOW makes it take its time.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [check, dir, report] = process.argv.slice(2);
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
