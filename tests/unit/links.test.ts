import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { linkTarget } from '../../electron/chat/links';

describe('links in messages to files and folders', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'np-links-'));
  const dir = path.join(root, 'My Chat (18)', 'artifacts');
  mkdirSync(dir, { recursive: true });
  const file = path.join(root, 'src', 'brainLayout.ts');
  mkdirSync(path.dirname(file));
  writeFileSync(file, 'export {};\n');

  it('takes file URLs, Windows paths and paths in the project', () => {
    expect(linkTarget(pathToFileURL(file).href, 'C:\\elsewhere')).toBe(file);
    // As models write them: file:///c:/Users/..., spaces escaped.
    expect(linkTarget(`file:///${dir.replace(/\\/g, '/').replace(/ /g, '%20')}`, 'C:\\elsewhere')).toBe(dir);
    expect(linkTarget(file, 'C:\\elsewhere')).toBe(file);
    expect(linkTarget('src/brainLayout.ts', root)).toBe(file);
    expect(linkTarget('My%20Chat%20(18)/artifacts', root)).toBe(dir);
  });

  it('drops a line on the end, and finds nothing where nothing is', () => {
    expect(linkTarget('src/brainLayout.ts#L12', root)).toBe(file);
    expect(linkTarget('src/brainLayout.ts:12', root)).toBe(file);
    expect(linkTarget('src/brainLayout.ts:12:4', root)).toBe(file);
    expect(linkTarget('src/missing.ts', root)).toBeNull();
    expect(linkTarget('file://%%bad', root)).toBeNull();
  });
});
