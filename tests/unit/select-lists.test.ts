import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '..', '..', 'src');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : name.endsWith('.tsx') ? [p] : [];
  });

describe('dropdown lists', () => {
  it('are all Select.tsx, which cuts a long name inside its box (a plain <select> lets it run out)', () => {
    const plain = files(SRC).filter((f) => /<select\b/.test(readFileSync(f, 'utf8')));
    expect(plain.map((f) => path.basename(f))).toEqual(['Select.tsx']);
  });
});
