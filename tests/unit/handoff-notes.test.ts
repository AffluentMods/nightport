import { describe, expect, it } from 'vitest';
import { HandoffNotes } from '../../electron/chat/handoff-notes';
import { roleNotice } from '../../electron/chat/roles';

const settings = () => {
  const kept = new Map<string, string>();
  return {
    getSetting: <T>(key: string, fallback: T): T => (kept.has(key) ? (JSON.parse(kept.get(key)!) as T) : fallback),
    setSetting: (key: string, value: unknown) => void kept.set(key, JSON.stringify(value)),
  };
};

describe("a huddle's handoff, left for the members that didn't write it", () => {
  it("goes along with the chat's next message, once, also after a restart", () => {
    const store = settings();
    new HandoffNotes(store).leave(4, 'The handoff.');
    const after = new HandoffNotes(store);
    expect(after.withMessage(5, 'Hi')).toBe('Hi');
    expect(after.withMessage(4, 'Hi')).toBe('The handoff.\n\nHi');
    expect(after.withMessage(4, 'Again')).toBe('Again');
  });

  it('waits again when the message it went along with is edited or tried again', () => {
    const store = settings();
    const notes = new HandoffNotes(store);
    notes.leave(4, 'The handoff.');
    expect(notes.withMessage(4, 'Hi', 10)).toBe('The handoff.\n\nHi');
    notes.leave(4, 'A second.');
    // A later message is taken back: nothing went along with that one.
    new HandoffNotes(store).cut(4, 12);
    new HandoffNotes(store).cut(5, 10);
    expect(notes.withMessage(4, 'Go on', 12)).toBe('A second.\n\nGo on');
    new HandoffNotes(store).cut(4, 10);
    expect(notes.withMessage(4, 'Hello', 10)).toBe('The handoff.\n\nA second.\n\nHello');
    expect(notes.withMessage(4, 'Again', 11)).toBe('Again');
  });

  it('a slash command goes alone, and the handoff waits for the message after it', () => {
    const notes = new HandoffNotes(settings());
    notes.leave(4, 'The handoff.');
    expect(notes.withMessage(4, '/compact')).toBe('/compact');
    expect(notes.withMessage(4, 'Go on')).toBe('The handoff.\n\nGo on');
  });

  it('a new role goes along the same way, and only the last of two', () => {
    const notes = new HandoffNotes(settings());
    notes.leave(4, 'The handoff.');
    notes.leaveRole(4, roleNotice('Reviewer', 'Check it.'));
    notes.leaveRole(4, roleNotice('Lead', 'Keep it whole.'));
    const said = notes.withMessage(4, 'Go on');
    expect(said).toContain('The handoff.');
    expect(said).toContain('Your role on this team: Lead.\nKeep it whole.');
    expect(said).not.toContain('Reviewer');
    notes.leaveRole(4, roleNotice(null, null));
    expect(notes.withMessage(4, 'Go on')).toContain('was taken back');
  });

  it('keeps the latest three for a chat, and not for ever more chats', () => {
    const notes = new HandoffNotes(settings());
    for (const n of [1, 2, 3, 4]) notes.leave(4, `H${n}`);
    expect(notes.withMessage(4, 'x')).toBe('H2\n\nH3\n\nH4\n\nx');
    for (let id = 1; id <= 60; id++) notes.leave(id, `for ${id}`);
    expect(notes.withMessage(1, 'x')).toBe('x');
    expect(notes.withMessage(60, 'x')).toBe('for 60\n\nx');
  });
});
