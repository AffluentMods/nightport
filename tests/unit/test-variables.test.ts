import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// A test run is steered by variables (stand-ins for the AI programs, short waits). An installed app must
// not obey them: whoever can set one could skip a question that guards money. So only a few files read
// them, and main.ts, which knows whether this is a test run, says so each time.
const ELECTRON = path.resolve(__dirname, '..', '..', 'electron');
const READS = /process\.env\.(SWITCHBOARD|NIGHTPORT)_[A-Z_]+/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return name === 'private' ? [] : files(p);
    return name.endsWith('.ts') ? [p] : [];
  });
}
const rel = (p: string) => path.relative(ELECTRON, p).replaceAll('\\', '/');

describe('the variables a test run is steered by', () => {
  it('are read in main.ts and paths.ts, by the stand-ins (the free AI has its own), and by the memory server for its own key', () => {
    const readers = files(ELECTRON)
      .filter((f) => READS.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort();
    expect(readers).toEqual(['ipc/free-ai.ts', 'main.ts', 'memory/stdio-server.ts', 'paths.ts', 'providers/fake.ts']);
  });

  it('count for nothing in an installed app', () => {
    for (const file of ['main.ts', 'paths.ts']) {
      const lines = readFileSync(path.join(ELECTRON, file), 'utf8').split(/\r?\n/);
      const loose = lines.flatMap((line, i) => {
        if (!READS.test(line)) return [];
        // The condition stands on the same line, or a few above in the same expression.
        const near = lines.slice(Math.max(0, i - 6), i + 1).join('\n');
        return /isPackaged|fakeProviders|devAccountApi/.test(near) ? [] : [`${file}:${i + 1}: ${line.trim()}`];
      });
      expect(loose).toEqual([]);
    }
  });

  it('the pretend free AI is made only in a test run', () => {
    const text = readFileSync(path.join(ELECTRON, 'ipc', 'free-ai.ts'), 'utf8');
    const makes = text.split(/\r?\n/).filter((l) => l.includes('forTests(') && !l.startsWith('function forTests('));
    expect(makes.map((l) => l.trim())).toEqual(['...(o.testRun ? forTests(root) : {}),']);
    const main = readFileSync(path.join(ELECTRON, 'main.ts'), 'utf8');
    expect(main.match(/\btestRun: .*/g)).toEqual(['testRun: fakeProviders,']);
  });
});
