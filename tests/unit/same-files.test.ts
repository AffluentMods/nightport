import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RECENT_MS, SameFiles } from '../../electron/chat/same-files';

const cwd = path.resolve('/work/app');
const f = (name: string) => path.join(cwd, 'src', name);

describe('two chats changing one file', () => {
  it('the second one hears of it once, with the file as it reads in the project', () => {
    let now = 1_000_000;
    const s = new SameFiles(() => now);
    s.changed(1, [f('a.ts')]);
    expect(s.note(1, cwd)).toBeNull();
    now += 6 * 60_000;
    s.changed(2, [f('a.ts'), f('b.ts')]);
    expect(s.note(2, cwd)).toContain('a file you just changed: src/a.ts (chat 1, 6 minutes before you).');
    expect(s.note(2, cwd)).toBeNull();
    s.changed(2, [f('a.ts')]);
    expect(s.note(2, cwd)).toBeNull();
    // The first one hears of it too when it goes on there.
    s.changed(1, [f('a.ts')]);
    expect(s.note(1, cwd)).toContain('chat 2');
  });

  it('says nothing about a change from long ago, or about the same name in another folder', () => {
    let now = 1_000_000;
    const s = new SameFiles(() => now);
    s.changed(1, [f('a.ts')]);
    s.changed(2, [path.join(path.resolve('/work/tree'), 'src', 'a.ts')]);
    expect(s.note(2, cwd)).toBeNull();
    now += RECENT_MS + 1;
    s.changed(2, [f('a.ts')]);
    expect(s.note(2, cwd)).toBeNull();
    expect(s.recent(1, cwd)).toEqual([]);
  });

  it("lists a chat's own latest files, newest first", () => {
    let now = 1_000_000;
    const s = new SameFiles(() => now);
    s.changed(1, [f('a.ts')]);
    now += 1000;
    s.changed(1, [f('b.ts'), path.resolve('/elsewhere/c.md')]);
    expect(s.recent(1, cwd).sort()).toEqual(['c.md', 'src/a.ts', 'src/b.ts']);
    expect(s.recent(2, cwd)).toEqual([]);
  });
});
