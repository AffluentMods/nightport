import { describe, expect, it } from 'vitest';
import {
  clampSidebarWidth,
  groupChatsByDay,
  SIDEBAR_DEFAULT_PX,
  SIDEBAR_MAX_PX,
  SIDEBAR_MIN_PX,
} from '../../src/sidebar-time';

describe('sidebar-time', () => {
  it('clamps sidebar width between min and max with 272px default', () => {
    expect(SIDEBAR_DEFAULT_PX).toBe(272);
    expect(clampSidebarWidth(100)).toBe(SIDEBAR_MIN_PX);
    expect(clampSidebarWidth(272)).toBe(272);
    expect(clampSidebarWidth(900)).toBe(SIDEBAR_MAX_PX);
  });

  it('groups chats into Today and Earlier buckets sorted newest first', () => {
    const now = new Date('2026-12-31T15:00:00');
    const items = [
      { id: 1, createdAt: '2026-12-28 10:00:00', activeAt: null, openedAt: null },
      {
        id: 2,
        createdAt: '2026-12-30 10:00:00',
        activeAt: new Date('2026-12-31T14:30:00').toISOString(),
        openedAt: null,
      },
      {
        id: 3,
        createdAt: '2026-12-29 10:00:00',
        activeAt: null,
        // Only looked at today: that does not move it.
        openedAt: new Date('2026-12-31T09:15:00').toISOString(),
      },
      { id: 4, createdAt: '2026-12-30 18:00:00', activeAt: null, openedAt: null },
    ];
    const { today, earlier } = groupChatsByDay(items, now);
    expect(today.map((c) => c.id)).toEqual([2]);
    expect(earlier.map((c) => c.id)).toEqual([4, 3, 1]);
  });
});
