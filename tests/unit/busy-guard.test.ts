import { describe, expect, it } from 'vitest';
import { workWords } from '../../electron/chat/busy-guard';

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
});
