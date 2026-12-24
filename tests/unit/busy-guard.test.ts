import { describe, expect, it } from 'vitest';
import { closeQuestion, workWords } from '../../electron/chat/busy-guard';

describe('closing or updating while chats work', () => {
  it('says nothing when nothing is working', () => {
    expect(workWords({ chats: [], huddles: 0 })).toBeNull();
  });
  it('names the chats, a few at most, and the huddles', () => {
    expect(workWords({ chats: ['Atlas'], huddles: 0 })).toBe('1 chat is still working ("Atlas").');
    expect(workWords({ chats: ['Atlas', 'Harbor'], huddles: 1 })).toBe(
      '2 chats are still working ("Atlas" and "Harbor"), and a huddle is still going.',
    );
    expect(workWords({ chats: ['A', 'B', 'C', 'D', 'E'], huddles: 0 })).toBe(
      '5 chats are still working ("A", "B", "C" and 2 more).',
    );
    expect(workWords({ chats: [], huddles: 2 })).toBe('2 huddles are still going.');
  });
  it('asks before closing on a huddle that waits for its write-up, on its own or with work going', () => {
    expect(closeQuestion({ chats: [], huddles: 0, waiting: 0 })).toBeNull();
    expect(closeQuestion({ chats: [], huddles: 0, waiting: 1 })).toEqual({
      title: 'Close Nightport with a huddle waiting?',
      body: 'A huddle waits for you to end it, and closing loses its room and final write-up.',
    });
    expect(closeQuestion({ chats: ['Atlas'], huddles: 0 })?.body).toBe(
      '1 chat is still working ("Atlas"). Closing stops them.',
    );
    expect(closeQuestion({ chats: ['Atlas'], huddles: 0, waiting: 2 })).toMatchObject({
      title: 'Close Nightport while chats are working?',
      body: expect.stringContaining('2 huddles wait for you to end them'),
    });
  });
});
