import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { huddleFiles, isListed } from '../../electron/chat/huddle-files';

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'np-hfiles-'));
  dirs.push(d);
  return d;
};
const put = (file: string, text = 'x', ageSeconds = 0) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  const t = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(file, t, t);
  return file;
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("a huddle's files", () => {
  it('lists its Downloads folder, what a guest left in its own folder and what each member wrote, newest first', async () => {
    const root = temp();
    const output = path.join(root, 'Downloads', 'Nightport huddles', 'run huddle 1');
    const guest = path.join(root, '.huddles', 'huddle-1-7-0');
    const shared = put(path.join(output, 'plan.md'), 'plan', 30);
    const left = put(path.join(guest, 'artifacts', 'mockup.html'), '<p>hi</p>', 20);
    const attached = put(path.join(guest, 'files', 'mine.png'), 'png', 10);
    const elsewhere = put(path.join(root, 'project', 'report.md'), 'report', 0);
    const files = await huddleFiles({
      members: [5, 7],
      output,
      // 5 takes part as itself; 7 works in its guest folder.
      runFolder: (m) => (m === 7 ? guest : undefined),
      written: (m) => (m === 5 ? [elsewhere, shared] : [shared, attached, path.join(root, 'gone.md')]),
      refused: async () => false,
    });
    expect(files.map((f) => f.name)).toEqual(['report.md', 'mockup.html', 'plan.md']);
    expect(files.find((f) => f.name === 'plan.md')!.by).toEqual([5, 7]);
    expect(files.find((f) => f.name === 'mockup.html')!.by).toEqual([7]);
    expect(files.find((f) => f.name === 'report.md')!.by).toEqual([5]);
    // What I attached isn't something it made; a file that's gone isn't listed.
    expect(isListed(files, attached)).toBe(false);
    expect(isListed(files, left)).toBe(true);
    expect(files.every((f) => path.isAbsolute(f.path))).toBe(true);
  });

  it('never lists a key or sign-in, and is empty with nothing made', async () => {
    const root = temp();
    const output = path.join(root, 'out');
    put(path.join(output, '.env'), 'SECRET=1');
    put(path.join(output, 'ok.txt'), 'fine');
    const files = await huddleFiles({
      members: [1],
      output,
      runFolder: () => undefined,
      written: () => [],
      refused: async (abs) => path.basename(abs) === '.env',
    });
    expect(files.map((f) => f.name)).toEqual(['ok.txt']);
    expect(files[0]!.by).toEqual([]);
    const none = { members: [1], output: null, runFolder: () => undefined, written: () => [] };
    expect(await huddleFiles({ ...none, refused: async () => false })).toEqual([]);
  });
});
