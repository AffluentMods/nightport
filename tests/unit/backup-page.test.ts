import { describe, expect, it } from 'vitest';
import type { BackupOff } from '../../electron/shared/types';
import * as words from '../../src/settings/backup-words';

// What Settings says about a backup: everything that is not in it, and everything that is off after it was put back.

const NOTHING_OFF: BackupOff = {
  schedules: [],
  toolServers: [],
  skills: [],
  networkProjects: [],
  teams: 0,
  reminders: 0,
  fullAuto: 0,
  copiesGone: 0,
  connections: 0,
  notesSkipped: 0,
};

describe('the words about a backup', () => {
  it('names every kind of thing that was left out, and says nothing when nothing was', () => {
    const none = { notesWithKeys: [], largeNotes: [], keyFolders: [], busyNotes: [], waitingMessages: 0 };
    expect(words.leftOutWords(none)).toEqual([]);
    const said = words.leftOutWords({
      notesWithKeys: ['garden.md'],
      largeNotes: ['a.md', 'b.md'],
      keyFolders: ['keys'],
      busyNotes: ['plan.md'],
      waitingMessages: 2,
    });
    expect(said).toHaveLength(5);
    expect(said.flatMap((s) => s.names)).toEqual(['garden.md', 'keys', 'a.md', 'b.md', 'plan.md']);
    expect(said[0]!.words).toBe('1 note looks like it has a key in it');
  });

  it('counts archived chats too, and says no notes of a copy that has none', () => {
    const holds = {
      kind: 'backup' as const,
      made: null,
      app: null,
      chats: 2,
      archivedChats: 1,
      messages: 1,
      lastMessageAt: null,
      projects: ['one'],
      settings: 3,
      look: true,
      notes: 4,
      memory: [],
    };
    expect(words.holdsWords(holds)).toBe('3 chats with 1 message, 1 project, 4 notes');
    expect(words.holdsWords({ ...holds, kind: 'database', notes: 0 })).toBe('3 chats with 1 message, 1 project');
  });

  it('has a line for each thing that can be off, with names hidden when asked', () => {
    expect(words.offWords(NOTHING_OFF)).toEqual([]);
    for (const key of Object.keys(NOTHING_OFF) as (keyof BackupOff)[]) {
      const value = Array.isArray(NOTHING_OFF[key]) ? ['Morning check'] : 1;
      const said = words.offWords({ ...NOTHING_OFF, [key]: value } as BackupOff, () => 'Hidden');
      expect(said, key).toHaveLength(1);
      expect(said[0], key).not.toContain('Morning check');
    }
  });

  it('shows a time from the database in the time here', () => {
    expect(words.date('2027-01-01 10:17:04')).toBe(words.date('2027-01-01T10:17:04.000Z'));
  });

  it('says when the last one was made by the calendar, not by hours', () => {
    const now = new Date(2027, 0, 10, 0, 30);
    expect(words.daysAgo(new Date(2027, 0, 10, 0, 5).toISOString(), now)).toBe('today');
    expect(words.daysAgo(new Date(2027, 0, 9, 23, 50).toISOString(), now)).toBe('yesterday');
    expect(words.daysAgo(new Date(2027, 0, 7, 12).toISOString(), now)).toBe('3 days ago');
    expect(words.daysAgo(new Date(2026, 5, 7, 12).toISOString(), now)).toContain('2026');
  });
});
