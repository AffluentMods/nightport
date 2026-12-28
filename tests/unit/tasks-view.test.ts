import { describe, expect, it } from 'vitest';
import type { FinishedTask, QueuedMessage, RunningTask, RunningTurn, TasksSnapshot } from '../../electron/shared/types';
import { cardsMoved } from '../../src/components/useCardGuard';
import { stopsOf, tasksLede, toolCount, troubled, waitWords, workingChats } from '../../src/components/tasksView';

// The Tasks page: what it says and in which order.

const turn = (chatId: number, startedAt: number, waiting = false): RunningTurn => ({
  chatId,
  provider: 'claude',
  startedAt,
  activity: waiting ? { kind: 'waiting', tool: 'Bash' } : { kind: 'writing' },
  activitySince: startedAt,
  toolUses: 0,
});
const task = (chatId: number, taskId: string, startedAt: number, background = false): RunningTask => ({
  chatId,
  taskId,
  kind: 'shell',
  description: taskId,
  background,
  startedAt,
  lastTool: null,
  summary: null,
});
const over = (id: string, chatId: number, outcome: FinishedTask['outcome'], kind: FinishedTask['kind'] = 'turn') => ({
  id,
  chatId,
  provider: 'claude' as const,
  kind,
  description: null,
  startedAt: 0,
  endedAt: 1,
  outcome,
});
const snap = (s: Partial<TasksSnapshot>): TasksSnapshot => ({ turns: [], tasks: [], finished: [], waiting: [], ...s });

describe('the Tasks page', () => {
  it('has the chats that wait for me first, then the longest at work', () => {
    expect(
      workingChats(
        snap({ turns: [turn(1, 50), turn(2, 90, true), turn(3, 10)], tasks: [task(1, 'a', 5), task(4, 'b', 20)] }),
      ),
    ).toEqual([2, 1, 3, 4]);
  });

  it('says in a sentence what runs', () => {
    expect(tasksLede(snap({}))).toBe('Nothing is running right now.');
    expect(tasksLede(snap({ turns: [turn(1, 0)] }))).toBe('1 chat is working.');
    expect(tasksLede(snap({ turns: [turn(1, 0), turn(2, 0, true)], tasks: [task(1, 'a', 0)] }))).toBe(
      '1 chat needs your OK, 1 chat is working and 1 task is running.',
    );
    expect(toolCount(1)).toBe('1 tool use');
    expect(toolCount(0)).toBe('');
  });

  it('keeps a chat whose last turn failed, until it works again', () => {
    // Newest first, as the board has them. Chat 1 failed and then answered; chat 2 failed last.
    const finished = [over('4', 1, 'done'), over('3', 2, 'error'), over('2', 1, 'error'), over('1', 2, 'done')];
    expect(troubled(snap({ finished })).map((f) => f.chatId)).toEqual([2]);
    expect(troubled(snap({ finished, turns: [turn(2, 5)] }))).toEqual([]);
    expect(troubled(snap({ finished: [over('1', 3, 'error', 'shell')] }))).toEqual([]);
  });

  it('stops every turn, and the tasks that outlive one', () => {
    expect(
      stopsOf(
        snap({ turns: [turn(1, 0)], tasks: [task(1, 'inside', 0), task(1, 'back', 0, true), task(2, 'left', 0)] }),
      ),
    ).toEqual([{ chatId: 1 }, { chatId: 1, taskId: 'back' }, { chatId: 2, taskId: 'left' }]);
  });

  it('says why a message has not gone', () => {
    const q = { held: false } as QueuedMessage;
    expect(waitWords(q, true, 'Codex')).toBe('Goes when Codex has finished what it is on.');
    expect(waitWords(q, false, 'Codex')).toContain('Waits for you');
    expect(waitWords({ ...q, held: true }, true, 'Codex')).toContain('Open for editing');
  });

  it('holds still when a card takes the place of another, not when one is added', () => {
    expect(cardsMoved(['a', 'b'], ['b'])).toBe(true);
    expect(cardsMoved(['a'], ['c'])).toBe(true);
    expect(cardsMoved(['a'], ['a', 'b'])).toBe(false);
    expect(cardsMoved([], ['a'])).toBe(false);
    expect(cardsMoved(['a'], [])).toBe(false);
  });
});
