import { describe, expect, it } from 'vitest';
import type { Chat } from '../../electron/shared/types';
import { groupRooms, roomKey, roomLead, roomTitle } from '../../src/rooms';

const chat = (id: number, title: string, provider: Chat['provider'], openedAt: string | null = null): Chat =>
  ({ id, title, provider, openedAt, createdAt: '2026-12-01 10:00:00' }) as unknown as Chat;

describe('rooms in the sidebar', () => {
  it('one room per name (case, spacing and a trailing number aside); other work stays a row', () => {
    const items = groupRooms([
      chat(1, 'Skylark', 'claude'),
      chat(2, 'Skylark', 'gemini'),
      chat(3, 'Skylark Support', 'claude'),
      chat(4, 'skylark', 'codex'),
      chat(5, 'Marketing', 'claude'),
      chat(6, 'HarborGame 2', 'claude'),
      chat(7, 'HarborGame', 'gemini'),
    ]);
    expect(items.map((i) => (i.kind === 'room' ? `room:${i.title}:${i.chats.map((c) => c.id)}` : i.chat.id))).toEqual([
      'room:Skylark:1,2,4',
      3,
      5,
      'room:HarborGame:6,7',
    ]);
    expect(roomKey('  Pantry   Planner 12 ')).toBe('pantry planner');
  });

  it('a room is always Claude, Gemini, Claude (work), Codex, whatever order they were made in', () => {
    const work = { ...chat(4, 'Skylark', 'claude'), claudeAccount: 'work' } as Chat;
    const [room] = groupRooms([
      chat(1, 'Skylark', 'codex'),
      work,
      chat(3, 'Skylark', 'gemini'),
      { ...chat(2, 'Skylark', 'claude'), claudeAccount: 'personal' } as Chat,
    ]);
    expect(room?.kind === 'room' && room.chats.map((c) => c.id)).toEqual([2, 3, 4, 1]);
  });

  it('a single chat, or one kept alone (a schedule), is never a room', () => {
    const items = groupRooms(
      [chat(1, 'Nightly', 'claude'), chat(2, 'Nightly', 'codex'), chat(3, 'Solo', 'gemini')],
      (c) => c.id === 2,
    );
    expect(items.map((i) => i.kind)).toEqual(['chat', 'chat', 'chat']);
  });

  it('its name is how most of its chats write it; a click opens the open one, else the last used', () => {
    expect(
      roomTitle([
        chat(1, 'pantryplanner', 'claude'),
        chat(2, 'pantryplanner', 'codex'),
        chat(3, 'PantryPlanner', 'gemini'),
      ]),
    ).toBe('pantryplanner');
    const room = [
      chat(1, 'A', 'claude', '2026-12-03 09:00:00'),
      chat(2, 'A', 'codex', '2026-12-04 09:00:00'),
      chat(3, 'A', 'gemini', null),
    ];
    expect(roomLead(room, 3).id).toBe(3);
    expect(roomLead(room, 99).id).toBe(2);
  });
});
