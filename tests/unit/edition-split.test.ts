import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// The public repo has no electron/private. So nothing outside it may import
// from it: only the build's '#edition-layer' alias reaches it, and the public build points that at
// electron/public-layer.ts. Private tests live in tests/unit/private and leave with it.
const ROOT = path.resolve(__dirname, '..', '..');

function files(dir: string, deep = true): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (deep) out.push(...files(p));
    } else if (/\.(ts|tsx|mts|mjs|js)$/.test(name)) out.push(p);
  }
  return out;
}

const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join('/');
const isPrivate = (p: string) => /^(electron\/private|src\/private|tests\/unit\/private)\//.test(rel(p));

describe('edition split', () => {
  it('no core file, page file or core test imports electron/private', () => {
    const offenders: string[] = [];
    for (const dir of ['electron', 'src', 'tests'])
      for (const f of files(path.join(ROOT, dir))) {
        if (isPrivate(f)) continue;
        const text = readFileSync(f, 'utf8');
        for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
          const spec = m[1]!;
          if (!spec.startsWith('.')) continue;
          const target = rel(path.resolve(path.dirname(f), spec));
          if (/^(electron|src)\/private/.test(target)) offenders.push(`${rel(f)} -> ${spec}`);
        }
      }
    expect(offenders).toEqual([]);
  });

  // Codex runs through its SDK in both editions, from electron/subscriptions. The Claude Agent SDK
  // is the private edition's alone: the public edition drives Claude Code with its own client
  // (electron/subscriptions/claude-cli.ts), so no file it has may name the package.
  it('the Codex SDK is only used inside electron/subscriptions', () => {
    const offenders = ['electron', 'src']
      .flatMap((d) => files(path.join(ROOT, d)))
      .filter((f) => !isPrivate(f) && !rel(f).startsWith('electron/subscriptions/'))
      .filter((f) => /@openai\/codex-sdk/.test(readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('no file the public repo gets names the Claude Agent SDK', async () => {
    // What the export leaves out (scripts/release/export-public.mjs, itself left out: the public
    // repo has only what it exports).
    const script = path.join(ROOT, 'scripts', 'release', 'export-public.mjs');
    const EXCLUDE: RegExp[] = existsSync(script) ? (await import(script)).EXCLUDE : [];
    const offenders = ['electron', 'src', 'tests', 'scripts']
      .flatMap((d) => files(path.join(ROOT, d)))
      .concat(files(ROOT, false))
      .filter((f) => !EXCLUDE.some((re) => re.test(rel(f))))
      .filter((f) => /@anthropic-ai\/claude-agent-sdk/.test(readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });
});
