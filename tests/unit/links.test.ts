import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { linkTarget, onNetwork, runsWhenOpened } from '../../electron/chat/links';

const tmps: string[] = [];
afterEach(() => {
  while (tmps.length) rmSync(tmps.pop()!, { recursive: true, force: true });
});

describe('linkTarget', () => {
  it.runIf(process.platform === 'win32')(
    'never looks at another computer for a link, but reads a project kept on one',
    () => {
      const here = 'C:\\work\\demo';
      expect(onNetwork('\\\\evil.example\\share\\x.html', here)).toBe(true);
      expect(linkTarget('file://evil.example/share/x.html', here)).toBeNull();
      expect(onNetwork('\\\\wsl.localhost\\Ubuntu\\home\\me\\a.txt', here)).toBe(false);
      expect(onNetwork('\\\\nas\\code\\app\\a.ts', '\\\\NAS\\code\\app')).toBe(false);
      expect(onNetwork('\\\\nas\\other\\a.ts', '\\\\nas\\code\\app')).toBe(true);
      expect(onNetwork('C:\\work\\a.ts', here)).toBe(false);
    },
  );

  it('resolves file URLs, spaces, encoded colons, backslashes, /C:/ prefixes, and line suffixes', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'np-links-'));
    tmps.push(dir);
    const sub = path.join(dir, 'releases');
    mkdirSync(sub, { recursive: true });
    const place = path.join(sub, 'Harbor-Game Demo RC2.rbxl');
    const note = path.join(dir, 'C# notes.md');
    writeFileSync(place, 'rbxl');
    writeFileSync(note, '# Notes');

    const fwd = place.replace(/\\/g, '/');
    expect(linkTarget(`file:///${fwd}`, dir)).toBe(place);
    expect(linkTarget(`file:///${encodeURI(fwd)}`, dir)).toBe(place);
    expect(linkTarget(`file:///${place}`, dir)).toBe(place);
    expect(linkTarget(`file://${fwd}`, dir)).toBe(place);
    expect(linkTarget(`file:///${fwd.replace(/^([A-Za-z]):/, '$1%3A')}`, dir)).toBe(place);
    expect(linkTarget(`/${fwd}`, dir)).toBe(place);
    expect(linkTarget(`<${place}>`, dir)).toBe(place);
    expect(linkTarget(`"${place}"`, dir)).toBe(place);
    expect(linkTarget(`${fwd}#L12`, dir)).toBe(place);
    expect(linkTarget(`${fwd}:42:10`, dir)).toBe(place);
    expect(linkTarget('releases/Harbor-Game%20Demo%20RC2.rbxl', dir)).toBe(place);
    expect(linkTarget('C# notes.md', dir)).toBe(note);
    expect(linkTarget(path.join(dir, 'missing.rbxl'), dir)).toBeNull();
    expect(linkTarget('<home>\\code\\missing.rbxl', dir)).toBeNull();
  });

  it('finds a path from my home folder, and one written the way Git Bash or WSL writes a Windows drive', () => {
    expect(linkTarget('~', '/')).toBe(path.resolve(os.homedir()));
    expect(linkTarget('~/no-such-file-here.txt', '/')).toBeNull();
    if (process.platform !== 'win32') return;
    const dir = mkdtempSync(path.join(os.tmpdir(), 'np-links-'));
    tmps.push(dir);
    writeFileSync(path.join(dir, 'a.ts'), '');
    const bash = path
      .join(dir, 'a.ts')
      .replace(/\\/g, '/')
      .replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
    const found = (s: string) => linkTarget(s, 'C:\\')?.toLowerCase();
    expect(found(bash)).toBe(path.join(dir, 'a.ts').toLowerCase());
    expect(found(`/mnt${bash}:12`)).toBe(path.join(dir, 'a.ts').toLowerCase());
    expect(found('/zz/a.ts')).toBeUndefined();
  });

  it('a folder that would run something is only ever shown, never opened', () => {
    expect(runsWhenOpened('/Applications/Tool.app', 'darwin')).toBe(true);
    expect(runsWhenOpened('/Users/me/x.workflow/', 'darwin')).toBe(true);
    expect(runsWhenOpened('/Users/me/.config', 'darwin')).toBe(false);
    expect(runsWhenOpened('/Users/me/release-1.2', 'darwin')).toBe(false);
    expect(runsWhenOpened('C:\\x\\p.{21EC2020-3AEA-1069-A2DD-08002B30309D}', 'win32')).toBe(true);
    expect(runsWhenOpened('C:\\x\\my.project', 'win32')).toBe(false);
    expect(runsWhenOpened('/srv/x.app', 'linux')).toBe(false);
  });
});
