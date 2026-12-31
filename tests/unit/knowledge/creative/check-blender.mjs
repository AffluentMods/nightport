// Runs the Python of the guides in a real Blender, on the processor only, without a window and without personal
// settings. Holds the guides on light and colour against the same Blender. Nothing is downloaded.
//   node tests/unit/knowledge/creative/check-blender.mjs <path to blender> [<path to another blender> ...]
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const entries = JSON.parse(
  readFileSync(join(HERE, '../../../../electron/knowledge/packs/creative-advanced.json'), 'utf8'),
);
const code = (e, kind) =>
  [...e.body.matchAll(new RegExp(`^\`\`\`${kind}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]).join('\n');
const slug = (e) => e.id.split('/')[2];
const js = (name) => {
  const text = code(
    entries.find((e) => slug(e) === name),
    'js',
  );
  return import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
};
const blenders = process.argv.slice(2);
if (!blenders.length) {
  console.error('needs the path to blender');
  process.exit(2);
}
const work = mkdtempSync(join(tmpdir(), 'creative-'));
const folder = join(work, 'code');
mkdirSync(folder);
const python = entries.filter((e) => code(e, 'python'));
for (const e of python) writeFileSync(join(folder, `${slug(e)}.py`), code(e, 'python'));
const colours = await js('same-colours-as-in-blender');
writeFileSync(join(folder, 'chart.json'), JSON.stringify(colours.CHART));
const units = await js('lights-in-real-units');
const tiles = await js('turntable-pictures-compared');
const jobs = await js('blender-jobs-that-fail-loudly');

let bad = 0;
const say = (ok, what) => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${what}`);
};
const run = (blender, name, scratch) => {
  const args = ['--background', '--factory-startup', '--python-exit-code', '1'];
  const r = spawnSync(blender, [...args, '--python', join(HERE, 'blender-cases.py'), '--', folder, name, scratch], {
    encoding: 'utf8',
    timeout: 600000,
    maxBuffer: 64e6,
  });
  const line = (r.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('CASE-DONE '));
  if (r.status === 0 && line) return JSON.parse(line.slice(10));
  console.log(`${r.error ?? ''}${r.stderr ?? ''}${r.stdout ?? ''}`.split('\n').slice(-14).join('\n'));
  return null;
};
try {
  for (const [n, blender] of blenders.entries()) {
    console.log((spawnSync(blender, ['--version'], { encoding: 'utf8' }).stdout ?? '').split('\n')[0]);
    const scratch = join(work, `run${n}`);
    mkdirSync(scratch);
    const file = (name) => join(scratch, name).replaceAll('\\', '/');
    for (const e of python) {
      if (slug(e) === 'blender-jobs-that-fail-loudly') continue;
      const result = run(blender, slug(e), scratch.replaceAll('\\', '/'));
      say(result, `${slug(e)} ${JSON.stringify(result)}`);
    }

    // The pictures of the turntable, by the comparison from the same guide.
    const [size, whole] = [128, 128 * 128 * 3];
    const raw = Object.fromEntries(
      ['a', 'b', 'c', 'd', 'no-ear', 'larger'].map((k) => [k, readFileSync(file(`${k}.rgb`))]),
    );
    const compare = (a, b) =>
      Array.from({ length: 8 }, (_, i) =>
        tiles.compareTiles(
          raw[a].subarray(i * whole, (i + 1) * whole),
          raw[b].subarray(i * whole, (i + 1) * whole),
          size,
          size,
        ),
      );
    const noise = [
      ['a', 'b'],
      ['b', 'c'],
      ['a', 'c'],
    ].map(([a, b]) => Math.max(...compare(a, b).map((s) => s.worst.off)));
    const limit = tiles.limitFrom(noise);
    say(
      tiles.verdict(compare('a', 'd'), limit).state === 'same',
      `the same model again: under the limit of ${limit.toFixed(2)}`,
    );
    for (const k of ['no-ear', 'larger']) {
      const v = tiles.verdict(compare('a', k), limit);
      const worst = Math.max(0, ...(v.look ?? []).map((l) => l.off));
      say(v.state === 'look', `${k}: ${v.look?.length} of 8 sides, worst tile ${worst.toFixed(1)}`);
    }

    const { lights = {} } = run(blender, 'lights', file('')) ?? {};
    const same = (a, b) => Math.abs(a - b) < 1e-6 * b;
    say(
      same(lights.point, units.fromBlender('POINT', 2).intensity) &&
        same(lights.spot, units.fromBlender('SPOT', 2).intensity) &&
        same(lights.directional, units.fromBlender('SUN', 2).intensity) &&
        Object.keys(lights).length === 3,
      `lights in the file as the guide works them out, no area light ${JSON.stringify(lights)}`,
    );
    const views = run(blender, 'colours', file('')) ?? {};
    for (const [name, pixels] of Object.entries(views)) {
      if (!pixels) console.log(`       this version has no view "${name}"`);
      else say(colours.whichView(pixels) === name, `the chart rendered with "${name}" is recognised`);
    }
    say(views.standard, 'the chart was rendered');

    // The guide on jobs: its script, its runner, and what Blender does without the exit code.
    const at = (name, text) => {
      writeFileSync(join(scratch, name), text);
      return join(scratch, name);
    };
    const own = join(folder, 'blender-jobs-that-fail-loudly.py');
    const none = jobs.runBlender(blender, { script: own, args: [file('none.glb')] }, [file('none.glb')]);
    say(!none.ok && /ended with 1/.test(none.why), `no file: ${none.why}`);
    const setup = at(
      'setup.py',
      `import bpy\nbpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(file('crate.blend'))})\n`,
    );
    spawnSync(blender, jobs.blenderArgs({ script: setup }), { encoding: 'utf8' });
    const good = jobs.runBlender(blender, { script: own, file: file('crate.blend'), args: [file('crate.glb')] }, [
      file('crate.glb'),
    ]);
    say(
      good.ok && good.report.meshes === 1 && statSync(file('crate.glb')).size > 500,
      `a crate: ${JSON.stringify(good)}`,
    );
    const breaks = at('breaks.py', 'raise ValueError("broken")\n');
    const plain = spawnSync(blender, ['--background', '--factory-startup', '--python', breaks], { encoding: 'utf8' });
    say(plain.status === 0, `without the exit code a broken script ends with ${plain.status}`);
    const loud = jobs.runBlender(blender, { script: breaks }, [file('x')]);
    say(!loud.ok && /ended with 1/.test(loud.why), `with it: ${loud.why}`);
    const quiet = jobs.runBlender(blender, { script: at('quiet.py', 'import sys\nsys.exit(0)\n') }, [file('x')]);
    say(!quiet.ok && /last line/.test(quiet.why), `ends early with 0: ${quiet.why}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
