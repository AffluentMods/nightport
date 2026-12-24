import { describe, expect, it } from 'vitest';
import { partitionHuddleMembers } from '../../src/components/huddleMembers';

describe('partitionHuddleMembers', () => {
  const members = [
    { id: 1, name: 'Claude' },
    { id: 2, name: 'Codex' },
    { id: 3, name: 'Gemini' },
  ];

  it('keeps all members online when none are out of usage', () => {
    expect(partitionHuddleMembers(members)).toEqual({ online: members, offline: [] });
    expect(partitionHuddleMembers(members, {})).toEqual({ online: members, offline: [] });
  });

  it('moves out-of-usage members to offline while preserving order in both groups', () => {
    const out = { 1: 'Claude limit reached', 3: 'Gemini usage limit' };
    expect(partitionHuddleMembers(members, out)).toEqual({
      online: [{ id: 2, name: 'Codex' }],
      offline: [
        { id: 1, name: 'Claude' },
        { id: 3, name: 'Gemini' },
      ],
    });
  });
});
