import { describe, expect, it } from 'vitest';
import { otherProjectFolders, projectsNote } from '../../electron/projects-note';
import type { Project } from '../../electron/shared/types';
import { projectReadRules } from '../../electron/vault/rules';

// "Check zestssh" from any chat: every model is told where my other projects are, and may read them.

const project = (id: number, name: string, path: string): Project => ({
  id,
  name,
  path,
  folderId: null,
  ord: id,
  createdAt: '2026-11-20 08:00:00',
});
const PROJECTS = [
  project(1, 'Chats', 'C:\\Users\\me\\Nightport\\.workspace'),
  project(2, 'ZestSSH', 'C:\\Users\\me\\StudioProjects\\ZestSSH'),
  project(3, 'Nightport', 'C:\\Users\\me\\StudioProjects\\SwitchBoard'),
];

describe('my projects, for every model', () => {
  it("lists the other projects by name and folder, not this chat's or Chats", () => {
    const note = projectsNote(PROJECTS, 3, [1]);
    expect(note).toContain("affluent's other projects on this PC");
    expect(note).toContain('- ZestSSH: C:\\Users\\me\\StudioProjects\\ZestSSH');
    expect(note).not.toContain('SwitchBoard');
    expect(note).not.toContain('.workspace');
    expect(note).toContain("don't change anything there unless affluent asks");
  });

  it('says nothing when there is no other project', () => {
    expect(projectsNote(PROJECTS.slice(0, 1), 1)).toBe('');
  });

  it('gives a chat in Chats every project of mine to read', () => {
    expect(otherProjectFolders(PROJECTS, 1, [1])).toEqual([
      'C:\\Users\\me\\StudioProjects\\ZestSSH',
      'C:\\Users\\me\\StudioProjects\\SwitchBoard',
    ]);
  });

  it("turns the folders into Claude Code read rules, and skips a path rules can't hold", () => {
    expect(projectReadRules(['C:\\Users\\me\\StudioProjects\\ZestSSH', 'C:\\odd (copy)'])).toEqual([
      'Read(//c/Users/me/StudioProjects/ZestSSH/**)',
    ]);
  });
});
