// The licences of the npm packages an app package holds, in one text: a bundler takes the files they
// came in away, and most of them ask to be passed on. forge.config.mts writes it into the package.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Not a script named after them (license-update.mjs).
const LICENCE_FILE = /^(licen[sc]e|copying|notice|third[-_ ]?party)(?!.*\.([cm]?[jt]sx?|json|map)$)/i;
const LINE = '-'.repeat(80);
/** The licences of packages that others built into theirs, in the form of the list made here. */
const BUILT_IN = path.join('scripts', 'release', 'built-in-licences.txt');

/** Where a package's own dependency lies in the lockfile: beside it, or in a folder further up, as Node looks. */
function placeOf(packages, from, name) {
  for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/node_modules/')))) {
    const place = `${at ? `${at}/` : ''}node_modules/${name}`;
    if (packages[place]) return place;
    if (!at.includes('/node_modules/')) return at ? placeOf(packages, '', name) : null;
  }
}

/** Where it lies on the disk. A git worktree has its packages in a folder further up (as edition.config.ts looks). */
function folderOf(root, place) {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    const found = path.join(dir, place);
    if (existsSync(path.join(found, 'package.json'))) return found;
    if (dir === path.dirname(dir)) return null;
  }
}

/** The packages a package brings inside its own build, by its source maps: they are nowhere in the lockfile. */
function builtInto(dir) {
  const names = new Set();
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!file.endsWith('.map') || file.includes('node_modules')) continue;
    const text = readFileSync(path.join(dir, file), 'utf8');
    if (!text.includes('node_modules')) continue;
    for (const source of JSON.parse(text).sources ?? []) {
      const at = String(source).replaceAll('\\', '/').split('node_modules/');
      if (at.length > 1)
        names.add(
          at
            .at(-1)
            .split('/', at.at(-1).startsWith('@') ? 2 : 1)
            .join('/'),
        );
    }
  }
  return names;
}

/**
 * Every package the app needs at run time, with its licence text: what package.json names under
 * `dependencies`, and what those need. The lockfile's own marks don't do: what a build tool needs too
 * is not marked as one. `skip` leaves out what this edition doesn't ship (`own`: named by the app
 * itself). A package that should be here and isn't stops the build, and so does one that is built into
 * another and has no licence in BUILT_IN.
 */
export function licenceTexts(root, skip = () => false) {
  const { packages = {} } = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const needs = (at) => {
    const p = packages[at];
    const peers = Object.keys(p.peerDependencies ?? {}).filter((n) => !p.peerDependenciesMeta?.[n]?.optional);
    return [...Object.keys(p.dependencies ?? {}), ...Object.keys(p.optionalDependencies ?? {}), ...peers];
  };
  const seen = new Set();
  const queue = needs('').map((name) => ({ name, from: '' }));
  /** Licence text -> the packages under it, so a text many share stands there once. */
  const byText = new Map();
  const add = (text, name) => byText.set(text, (byText.get(text) ?? new Set()).add(name));
  const walked = new Set();
  /** Built into others -> the first one it was found in. */
  const inside = new Map();
  while (queue.length) {
    const { name, from } = queue.shift();
    const place = placeOf(packages, from, name);
    if (!place || seen.has(place) || skip(name, from === '')) continue;
    seen.add(place);
    const p = packages[place];
    const dir = folderOf(root, place);
    if (!dir) {
      // Made for another system: npm leaves it out here.
      if (p.optional || p.devOptional || p.peer) continue;
      throw new Error(`${name} ${p.version} is not installed, so its licence can't go into the package. Run npm ci.`);
    }
    queue.push(...needs(place).map((n) => ({ name: n, from: place })));
    const files = readdirSync(dir, { withFileTypes: true })
      .filter((f) => f.isFile() && LICENCE_FILE.test(f.name))
      // In one order on every system: the disk's own differs, and texts are compared to share them.
      .map((f) => f.name)
      .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1))
      .map((name) => readFileSync(path.join(dir, name), 'utf8').replace(/\r\n/g, '\n').trim());
    const text =
      files.join('\n\n') || `Licence: ${p.license ?? 'see the package'} (the package comes without a licence file)`;
    add(text, `${name} ${p.version}`);
    walked.add(name);
    for (const n of builtInto(dir)) if (!inside.has(n)) inside.set(n, name);
  }
  const given = new Map();
  const file = path.join(root, BUILT_IN);
  if (existsSync(file)) {
    const [, ...blocks] = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split(`\n${LINE}\n`);
    for (let i = 0; i + 1 < blocks.length; i += 2)
      for (const name of blocks[i].split('\n')) given.set(name, blocks[i + 1].trim());
  }
  for (const [name, by] of inside) {
    if (walked.has(name)) continue;
    if (!given.has(name)) throw new Error(`${by} has ${name} built into it. Put its licence into ${BUILT_IN}.`);
    add(given.get(name), `${name} (in ${by})`);
  }
  const parts = [...byText].map(([text, names]) => ({ names: [...names].sort(), text }));
  parts.sort((a, b) => (a.names[0] < b.names[0] ? -1 : 1));
  return [
    'The npm packages in this app, each under its own licence.',
    ...parts.map((p) => `${LINE}\n${p.names.join('\n')}\n${LINE}\n\n${p.text}`),
  ]
    .join('\n\n')
    .concat('\n');
}
