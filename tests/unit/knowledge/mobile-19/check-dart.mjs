// Takes the Dart out of the Flutter guide as it stands in the pack, and analyses and tests it in a project of its own in
// the temp folder. Nothing is downloaded: the packages must be in the local pub cache.
//   node tests/unit/knowledge/mobile-19/check-dart.mjs
// FLUTTER=<path of the flutter program> takes another one than the first in PATH.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACK = join(HERE, '../../../../electron/knowledge/packs/mobile-19.json');
const GUIDE = 'mobile/flutter-platform/widget-package-or-own-channel';
const flutter = process.env.FLUTTER ?? 'flutter';

const guide = JSON.parse(readFileSync(PACK, 'utf8')).find((e) => e.id === GUIDE);
const code = [...guide.body.matchAll(/^```dart\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
if (code.length !== 1) throw new Error('the guide should have one piece of Dart');

const temp = mkdtempSync(join(tmpdir(), 'kn19-dart-'));
try {
  for (const d of ['lib', 'test']) mkdirSync(join(temp, d));
  writeFileSync(join(temp, 'lib/note_screen.dart'), code[0]);
  copyFileSync(join(HERE, 'note_screen_test.dart'), join(temp, 'test/note_screen_test.dart'));
  writeFileSync(
    join(temp, 'pubspec.yaml'),
    `name: kn19_example
publish_to: none
environment:
  sdk: ^3.14.0
dependencies:
  flutter:
    sdk: flutter
  material_ui: ^1.11.0
dev_dependencies:
  flutter_test:
    sdk: flutter
  flutter_lints: ^6.0.0
flutter:
  uses-material-design: true
`,
  );
  writeFileSync(join(temp, 'analysis_options.yaml'), 'include: package:flutter_lints/flutter.yaml\n');
  for (const args of [
    ['pub', 'get', '--offline'],
    ['analyze', '--no-pub'],
    ['test', '--no-pub', '-j', '2'],
  ]) {
    console.log(`> flutter ${args.join(' ')}`);
    // On Windows flutter is a batch file, which needs the shell. The words are fixed, so one line is safe.
    const run = spawnSync(`"${flutter}" ${args.join(' ')}`, { cwd: temp, stdio: 'inherit', shell: true });
    if (run.status !== 0) {
      process.exitCode = 1;
      break;
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
