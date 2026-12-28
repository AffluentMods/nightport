import type { ChatCandidate } from '../electron/shared/chat-resolver';

/**
 * When each picked chat starts, as Broadcast does it: a chat finishes what it is on first, and two that work in the
 * same folder go one after the other, in the order they were picked.
 */
export function startOrder(
  picked: readonly number[],
  candidates: readonly Pick<ChatCandidate, 'chatId' | 'projectId' | 'branch' | 'busy' | 'paused'>[],
): Map<number, { when: 'now' | 'busy' | 'paused' } | { when: 'after'; chatId: number }> {
  const byId = new Map(candidates.map((c) => [c.chatId, c]));
  const last = new Map<string, number>();
  const order: ReturnType<typeof startOrder> = new Map();
  for (const id of picked) {
    const c = byId.get(id);
    if (!c) continue;
    if (c.paused) {
      order.set(id, { when: 'paused' });
      continue;
    }
    // A chat with its own copy has a folder of its own.
    const folder = c.branch ? `chat:${id}` : `project:${c.projectId}`;
    const before = last.get(folder);
    order.set(
      id,
      c.busy ? { when: 'busy' } : before === undefined ? { when: 'now' } : { when: 'after', chatId: before },
    );
    last.set(folder, id);
  }
  return order;
}
