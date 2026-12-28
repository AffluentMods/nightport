import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { settingsSectionsFor } from '../../src/public-ui/catalog';

// "Add one in Settings, AIs and accounts": such a line sends the reader to a page, so the page has to be
// there under that name. The pages were renamed once and thirty of these lines went on with the old names.
const ROOT = path.resolve(__dirname, '..', '..');
const files = (at: string): string[] => {
  const p = path.join(ROOT, at);
  if (!existsSync(p)) return [];
  if (statSync(p).isFile()) return [at];
  return readdirSync(p).flatMap((name) => (name === 'node_modules' ? [] : files(`${at}/${name}`)));
};
const PAGES = settingsSectionsFor('private').map((s) => s.label);

/** Other programs' settings, and the phone app's own. */
const OTHERS: [file: RegExp, words: string][] = [
  [/^electron\/shared\/mcp-catalog\.ts$/, 'Developer settings'],
  [/^electron\/vault\/claude-export\.ts$/, 'Privacy, Export data'],
  [/^src\/components\/VaultSettings\.tsx$/, 'Developer, Edit Config'],
  [/^src\/components\/GetStartedPane\.tsx$/, 'Billing'],
  [/^phone\//, 'Your PC'],
  [/^phone\//, 'Licenses'],
];

describe('a text that names a page of Settings', () => {
  it('names one there is', () => {
    const wrong = ['electron', 'src', 'phone/lib', 'phone/test', 'phone/tool']
      .flatMap(files)
      .filter((f) => /\.(ts|tsx|dart|html)$/.test(f))
      .flatMap((f) => {
        const text = readFileSync(path.join(ROOT, f), 'utf8');
        // A line of text may be broken after the comma, in a string or a comment.
        return [...text.matchAll(/(?<![A-Za-z])Settings(?:,| >| -&gt;)(?:\s|['"+/*])+(?=[A-Z])/g)].flatMap((m) => {
          const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 80);
          const flat = rest.replace(/['"+/*\s]+/g, ' ');
          const fine =
            PAGES.some((p) => flat.startsWith(p)) || OTHERS.some(([file, w]) => file.test(f) && flat.startsWith(w));
          return fine ? [] : [`${f}: Settings, ${flat.slice(0, 40)}`];
        });
      });
    expect(wrong).toEqual([]);
  });
});
