import { describe, expect, it } from 'vitest';
import { deleteTargets, targetsName } from '../../electron/shared/delete-targets';

const bash = (command: string) => deleteTargets('Bash', { command });
const shell = (command: string) => deleteTargets('PowerShell', { command });

describe('what a plain delete command names', () => {
  it('reads the files and folders', () => {
    expect(bash('rm -rf build')).toEqual(['build']);
    expect(bash('rm -- -odd.txt "two words.txt"')).toEqual(['-odd.txt', 'two words.txt']);
    expect(bash("rm -r --force 'a b' c/d")).toEqual(['a b', 'c/d']);
    expect(shell('Remove-Item -Recurse -Force -Path .\\out\\old')).toEqual(['.\\out\\old']);
    expect(shell('rd "C:\\made up\\build"')).toEqual(['C:\\made up\\build']);
  });

  it('never guesses where the shell would do more', () => {
    for (const c of [
      'rm -rf *',
      'rm -rf build && git push',
      'rm -rf $OUT',
      'rm "$OUT"',
      'rm -rf build | cat',
      'rm a\\ b',
      'rm {a,b}',
      'rm -rf ~',
      'rm "open',
      'cd out; rm -rf build',
      'sudo rm -rf build',
      'rm --no-preserve-root build',
      'rm -rf',
      '',
    ])
      expect(bash(c), c).toBeNull();
    for (const c of ['Remove-Item a,b', 'Remove-Item -Include x y', 'del build -ErrorAction Stop', 'ri (gci)'])
      expect(shell(c), c).toBeNull();
  });

  it('gives no name to a root, the folder itself or the one above', () => {
    for (const c of ['rm -rf /', 'rm -rf .', 'rm -rf ..', 'rm -rf a/..', 'rm -rf ./']) expect(bash(c), c).toBeNull();
    expect(shell('rd C:\\')).toBeNull();
  });

  it('reads commands only', () => {
    expect(deleteTargets('Write', { command: 'rm a' })).toBeNull();
    expect(deleteTargets('Bash', null)).toBeNull();
  });

  it('calls them by name, or by number', () => {
    expect(targetsName(['app/out/build/'])).toBe('build');
    expect(targetsName(['.\\out\\old.txt'])).toBe('old.txt');
    expect(targetsName(['a', 'b', 'c'])).toBe('3 items');
  });
});
