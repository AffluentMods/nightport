import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// The public repo has no electron/private (docs/PUBLIC-PLAN.md). So nothing outside it may import
// from it: only the build's '#edition-layer' alias reaches it, and the public build points that at
// electron/public-layer.ts. Private tests live in tests/unit/private and leave with it.
const ROOT = path.resolve(__dirname, '..', '..');

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx|mts)$/.test(name)) out.push(p);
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

  it('the subscription SDKs are only used inside electron/private', () => {
    const offenders = ['electron', 'src']
      .flatMap((d) => files(path.join(ROOT, d)))
      .filter((f) => !isPrivate(f))
      .filter((f) => /@anthropic-ai\/claude-agent-sdk|@openai\/codex-sdk/.test(readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });
});
