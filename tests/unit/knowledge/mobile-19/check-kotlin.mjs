// Compiles the Kotlin of each guide as it stands in mobile-19.json, against the real Android and Jetpack classes. The
// same way as tests/unit/knowledge/mobile/check-kotlin.mjs, with more libraries and the compiler plugin of Compose.
// It says whether every call exists with these types. It does not run anything on a phone.
//   node tests/unit/knowledge/mobile-19/check-kotlin.mjs
// Nothing is downloaded: it takes the compiler of Android Studio, the newest installed Android platform, and the
// libraries that Gradle has fetched before. Set KOTLINC (folder with lib/), ANDROID_HOME, GRADLE_USER_HOME or JAVA to use
// others. Without them it ends with code 2 and says what is missing. PACK_FILE=<file> takes the guides from there.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACK = process.env.PACK_FILE ?? join(HERE, '../../../../electron/knowledge/packs/mobile-19.json');
const windows = process.platform === 'win32';
const first = (...paths) => paths.filter(Boolean).find((p) => existsSync(p));
const studio = first(
  windows && join(process.env.ProgramFiles ?? '', 'Android', 'Android Studio'),
  '/Applications/Android Studio.app/Contents',
  '/opt/android-studio',
);
const kotlinc = first(process.env.KOTLINC, studio && join(studio, 'plugins', 'Kotlin', 'kotlinc'));
const java = first(process.env.JAVA, studio && join(studio, 'jbr', 'bin', windows ? 'java.exe' : 'java'));
const sdk = first(process.env.ANDROID_HOME, windows && join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk'));
const cache = join(process.env.GRADLE_USER_HOME ?? join(homedir(), '.gradle'), 'caches', 'modules-2', 'files-2.1');

const missing = (what) => {
  console.error(`not checked: ${what} is missing`);
  process.exit(2);
};
if (!kotlinc) missing('the Kotlin compiler');
if (!java) missing('Java');
if (!sdk) missing('the Android SDK');
if (!existsSync(cache)) missing('the Gradle cache');

/** Compares 1.10.1 with 1.9.3. */
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};
const platform = readdirSync(join(sdk, 'platforms'))
  .filter((p) => /^android-[\d.]+$/.test(p) && existsSync(join(sdk, 'platforms', p, 'android.jar')))
  .sort((a, b) => newer(a.slice(8), b.slice(8)))
  .at(-1);
if (!platform) missing('an Android platform');

// Whole groups, newest stable version of each library: the needed classes and what those rest on.
const GROUPS = [
  'androidx.activity',
  'androidx.annotation',
  'androidx.arch.core',
  'androidx.camera',
  'androidx.collection',
  'androidx.compose.animation',
  'androidx.compose.foundation',
  'androidx.compose.material3',
  'androidx.compose.material3.adaptive',
  'androidx.compose.runtime',
  'androidx.compose.ui',
  'androidx.concurrent',
  'androidx.core',
  'androidx.datastore',
  'androidx.fragment',
  'androidx.glance',
  'androidx.health.connect',
  'androidx.lifecycle',
  'androidx.media3',
  'androidx.navigationevent',
  'androidx.savedstate',
  'androidx.versionedparcelable',
  'androidx.window',
  'androidx.window.extensions.core',
  'androidx.work',
  'com.google.android.gms',
  'com.google.guava',
  'com.google.mlkit',
  'org.jetbrains.kotlinx',
];
const temp = mkdtempSync(join(tmpdir(), 'kn19-kotlin-'));
try {
  const jars = [join(sdk, 'platforms', platform, 'android.jar')];
  const named = [];
  for (const group of GROUPS.filter((g) => existsSync(join(cache, g))))
    for (const lib of readdirSync(join(cache, group))) {
      if (group === 'org.jetbrains.kotlinx' && !/^kotlinx-coroutines-(core-jvm|android)$/.test(lib)) continue;
      if (group === 'com.google.guava' && !/^(guava|listenablefuture)$/.test(lib)) continue;
      const versions = readdirSync(join(cache, group, lib)).filter((v) =>
        // Health Connect is in the cache as an early version only.
        (group === 'androidx.health.connect' ? /^[\d.]+(-(alpha|beta|rc)\d+)?$/ : /^[\d.]+(-(jre|android))?$/).test(v),
      );
      const found = versions
        .sort((a, b) => newer(a.replace(/-.*/, ''), b.replace(/-.*/, '')))
        .reverse()
        .flatMap((v) => {
          const files = readdirSync(join(cache, group, lib, v), { recursive: true }).map(String);
          return files
            .filter((f) => /\.(jar|aar)$/.test(f) && !/(sources|javadoc|samples)\.jar$/.test(f))
            .map((f) => [v, f]);
        })[0];
      if (!found) continue;
      const file = join(cache, group, lib, ...found);
      if (file.endsWith('.jar')) jars.push(file);
      else {
        const out = join(temp, 'libs', `${group}.${lib}`);
        mkdirSync(out, { recursive: true });
        // bsdtar of Windows and macOS reads zip files; elsewhere unzip does.
        const tar = windows ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
        const done = spawnSync(tar, ['-xf', file, '-C', out, 'classes.jar']);
        if (done.status !== 0) spawnSync('unzip', ['-q', file, 'classes.jar', '-d', out]);
        if (!existsSync(join(out, 'classes.jar'))) continue;
        jars.push(join(out, 'classes.jar'));
      }
      named.push(`${lib} ${found[0]}`);
    }

  const guides = new Map();
  const src = join(temp, 'src');
  mkdirSync(src);
  for (const [n, e] of JSON.parse(readFileSync(PACK, 'utf8')).entries()) {
    const blocks = [...e.body.matchAll(/^```kotlin\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
    for (const [i, text] of blocks.entries()) {
      const name = `Guide${n}_${i}.kt`;
      guides.set(name, e.id);
      writeFileSync(join(src, name), `package guide${n}_${i}\n${text}`);
    }
  }
  if (!guides.size) throw new Error('the pack has no Kotlin');
  const args = [
    '-cp',
    jars.join(delimiter),
    '-jvm-target',
    '17',
    '-no-stdlib',
    '-no-reflect',
    '-Xskip-metadata-version-check',
    `-Xplugin=${join(kotlinc, 'lib', 'compose-compiler-plugin.jar')}`,
    '-d',
    join(temp, 'out'),
    src,
  ];
  args[1] += delimiter + join(kotlinc, 'lib', 'kotlin-stdlib.jar');
  const list = join(temp, 'args');
  writeFileSync(list, args.map((a) => `"${a.replaceAll('\\', '/')}"`).join('\n'));
  const compiler = join(kotlinc, 'lib', 'kotlin-compiler.jar');
  const run = spawnSync(java, ['-cp', compiler, 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', `@${list}`], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  const lines = `${run.stdout}${run.stderr}`.split(/\r?\n/).filter((l) => /(error|warning): /.test(l));
  for (const l of lines) {
    const file = [...guides.keys()].find((k) => l.includes(k));
    console.error(file ? `${guides.get(file)}: ${l.slice(l.indexOf(file))}` : l);
  }
  const classes = existsSync(join(temp, 'out'))
    ? readdirSync(join(temp, 'out')).filter((d) => d.startsWith('guide')).length
    : 0;
  const errors = lines.filter((l) => l.includes('error: ')).length;
  const main = named.filter((l) =>
    /^(window|media3-exoplayer|glance-appwidget|camera-core|connect-client|play-services-location|ui-android|adaptive-android) /.test(
      l,
    ),
  );
  console.log(`${platform}, ${main.join(', ')}, ${basename(PACK)}`);
  console.log(
    `${guides.size} pieces of Kotlin, ${classes} compiled, ${errors} errors, ${lines.length - errors} warnings`,
  );
  if (run.status !== 0 && !errors) console.error(run.stderr || run.error);
  process.exitCode = run.status === 0 && classes === guides.size ? 0 : 1;
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
