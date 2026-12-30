// What a team's chats are told about committing in the folder they share, and that git does what those words say.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMMIT_WORDS, taskText, teamNote } from '../../electron/chat/team-words';
import type { Chat, Team, TeamTask } from '../../electron/shared/types';

const team = {
  id: 1,
  projectId: 1,
  folderId: null,
  leadChatId: 1,
  builders: [2, 3],
  jobs: {},
  ideas: false,
  paused: null,
  stopAt: null,
  tasks: [],
} as Team;
const chat = (id: number) => ({ id, title: `Chat ${id}`, provider: 'claude' }) as Chat;
const note = (id: number) => teamNote(team, { id }, chat, false);

describe('the words', () => {
  it('reach the lead and every builder, as they are', () => {
    for (const id of [1, 2, 3]) {
      expect(note(id)).toContain(COMMIT_WORDS);
      expect(note(id)).toContain('git checkout, switch, stash, reset or clean');
    }
  });

  it("leave the yes to the user and the project's rules, and promise nothing", () => {
    expect(COMMIT_WORDS).toContain("only when the user or this project's rules allow it");
    expect(COMMIT_WORDS).toContain('the lead can ask for a commit, not allow one');
    expect(COMMIT_WORDS).not.toMatch(/will (pass|be allowed|go through)|is always allowed/i);
  });

  it('make the commit a step of its own, by name, after a look, and stop at a file two chats changed', () => {
    const look = COMMIT_WORDS.indexOf('git diff HEAD -- <your files>');
    const commit = COMMIT_WORDS.indexOf('git commit -m "..." -- <your files>');
    expect(look).toBeGreaterThan(0);
    expect(commit).toBeGreaterThan(look);
    expect(COMMIT_WORDS).toContain('with no other command in it');
    expect(COMMIT_WORDS).toContain('Never a bare git commit, -a or add -A');
    expect(COMMIT_WORDS).toContain('Leave that staged as it is');
    expect(COMMIT_WORDS).toMatch(/changes that are not yours, or you can't tell, stop: commit nothing, undo nothing/);
  });

  it('end at a refusal: the reason and the files that are left, and no way around it', () => {
    expect(COMMIT_WORDS).toMatch(/no second try, no other way around it, no change to a permission or a setting/);
    expect(COMMIT_WORDS).toMatch(/what was refused, the reason in its own words, and which files are not committed/);
    // The lead doesn't undo that by sending it back.
    expect(note(1)).toMatch(/don't send it back to try again or another way, and don't commit them for it/);
    expect(note(2)).not.toContain('A builder whose commit was refused');
  });

  it('ask for no commit in the task itself', () => {
    const t = { n: 1, title: 'Map', brief: 'Build it.', files: ['maps'], after: [], note: null } as unknown as TeamTask;
    expect(taskText(t, { id: 1 }, [])).not.toMatch(/commit/i);
  });
});

describe('git does what they say', () => {
  let dir: string;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (file: string, text: string) => writeFileSync(path.join(dir, file), text);
  const inLast = () => git('show', '--name-only', '--format=', 'HEAD').split('\n').sort();
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'np-commit-'));
    git('init', '-q');
    // This throwaway repository's own, so the test needs none on the computer.
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.autocrlf', 'false');
    write('mine.txt', 'one\n');
    write('theirs.txt', 'one\n');
    git('add', '--', 'mine.txt', 'theirs.txt');
    git('commit', '-qm', 'one');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

  it('a new and a changed file go in by name, and what another chat staged stays staged', () => {
    write('mine.txt', 'two\n');
    write('new.txt', 'new\n');
    write('theirs.txt', 'half done\n');
    git('add', '--', 'theirs.txt');
    git('add', '--', 'new.txt');
    git('commit', '-qm', 'two', '--', 'mine.txt', 'new.txt');
    expect(inLast()).toEqual(['mine.txt', 'new.txt']);
    expect(git('diff', '--cached', '--name-only')).toBe('theirs.txt');
    expect(git('show', ':theirs.txt')).toBe('half done');
  });

  it("a bare commit takes the other chat's file along, which is why there is none", () => {
    write('mine.txt', 'two\n');
    write('theirs.txt', 'half done\n');
    git('add', '--', 'theirs.txt');
    git('add', '--', 'mine.txt');
    git('commit', '-qm', 'two');
    expect(inLast()).toEqual(['mine.txt', 'theirs.txt']);
  });

  it("the look shows another chat's lines in a file of mine, staged or not, which a name can't keep out", () => {
    write('mine.txt', 'one\ntheir line\n');
    git('add', '--', 'mine.txt');
    write('mine.txt', 'one\ntheir line\nmy line\n');
    const seen = git('diff', 'HEAD', '--', 'mine.txt');
    expect(seen).toContain('+their line');
    expect(seen).toContain('+my line');
    git('commit', '-qm', 'both', '--', 'mine.txt');
    expect(git('show', 'HEAD:mine.txt')).toContain('their line');
  });
});
