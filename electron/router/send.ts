// Sending a message through the router (Phase 10.5): the IPC handler's whole path, here so tests
// run exactly what the app runs. No Electron imports.
import type { Logger } from '../log';
import type { Chat, HistoryItem, OperatorCard, ProviderId, Tier } from '../shared/types';
import type { ChatManager } from '../chat/manager';
import { Store, UserError } from '../store/repo';
import type { Operator } from './operator';
import type { Router } from './router';

export interface SendDeps {
  store: Store;
  chats: ChatManager;
  router: Router;
  operator: Operator;
  /** A new chat with that model in the project (folder, defaults and index notes included). */
  createChat(projectId: number, title: string, provider: ProviderId): Promise<Chat>;
  /** Claude Code's own command or skill by that name (/compact, /context), as it last reported them. */
  claudeKnows?(name: string): boolean;
  /** A skill by that name that this chat has: any model can be pointed to it. */
  isSkill?(name: string, chatId: number): boolean;
  log: Logger;
}

/** A chat's first title, from my message: its first line, cut at a word, at most 60 characters. */
export function titleFrom(text: string): string {
  const line = text.trim().split('\n')[0]!.replace(/\s+/g, ' ').trim();
  if (line.length <= 60) return line || 'New chat';
  const cut = line.slice(0, 57);
  const at = cut.lastIndexOf(' ');
  return `${(at > 30 ? cut.slice(0, at) : cut).replace(/[\s,.;:!?-]+$/, '')}...`;
}

export interface SendResult {
  chatId: number;
  projectId: number;
  card?: OperatorCard;
  /** The chat was working, so the message waits in its queue: the queued message's id. */
  queued?: number;
  /** It went at once: the message's id. */
  messageId?: number;
  /** The chat is paused: the message is in it, and goes to the model when I say so. */
  held?: boolean;
  /** Tests only: settles when the classifier's suggestion is stored. */
  suggestion?: Promise<void>;
}

const isHeld = (item: HistoryItem): boolean => item.type === 'message' && Boolean(item.held);

/** The router decides first, before anything is stored; then the message goes where it said. */
export async function routeAndSend(
  d: SendDeps,
  chatId: number,
  text: string,
  attachmentIds: number[] = [],
): Promise<SendResult> {
  const from = d.store.getChat(chatId);
  const decision = d.router.decide(from, text);
  if (decision.kind === 'command') {
    // In a Claude chat, a command that isn't Nightport's but is Claude Code's own (or a skill) goes
    // to Claude as typed: Claude Code runs it.
    // A skill goes to whichever model the chat has, with a line that tells it which one (skills/guide.ts).
    if (
      !d.operator.knows(decision.name) &&
      (d.isSkill?.(decision.name, chatId) || (from.provider === 'claude' && d.claudeKnows?.(decision.name)))
    ) {
      if (d.chats.isBusy(chatId)) {
        const q = d.chats.enqueue(chatId, text.trim(), attachmentIds);
        return { chatId, projectId: from.projectId, queued: q.id };
      }
      const item = d.chats.send(chatId, text.trim(), attachmentIds);
      return { chatId, projectId: from.projectId, messageId: item.id, held: isHeld(item) };
    }
    // Tier 1: run by Nightport, shown as a card, never stored as a message or seen by a model.
    const card = await d.operator.run(decision.name, decision.args, from);
    return { chatId, projectId: from.projectId, card };
  }
  if (decision.chat?.id !== chatId && attachmentIds.length)
    throw new UserError(
      'Attachments stay with the chat they were added to. Send this without the prefix, or attach them in that chat.',
    );
  const target = decision.chat ?? (await d.createChat(from.projectId, titleFrom(decision.text), decision.provider));
  // That chat is working: the message waits in its queue and goes as its own turn when this one ends.
  if (d.chats.isBusy(target.id)) {
    const q = d.chats.enqueue(target.id, decision.text, attachmentIds);
    return { chatId: target.id, projectId: target.projectId, queued: q.id };
  }
  const item = d.chats.send(target.id, decision.text, attachmentIds);
  const went = { chatId: target.id, projectId: target.projectId, messageId: item.id, held: isHeld(item) };
  if (decision.rule === 'none') {
    if (!d.router.suggesting) return went;
    // D2: it stays here; the classifier's tier arrives as a suggestion chip within 3 seconds.
    const suggestion = d.router
      .suggest(target, item.id, decision.text)
      .then(() => d.chats.refreshItem(target.id, item.id))
      .catch((e: unknown) => d.log.warn('route_suggest_failed', { chatId, error: String(e) }));
    return { ...went, suggestion };
  }
  d.router.record({
    fromChatId: chatId,
    toChatId: target.id,
    messageId: item.id,
    rule: decision.rule,
    finalTier: decision.tier,
    provider: decision.provider,
    reason: decision.reason,
    override: decision.rule === 'route',
  });
  d.chats.refreshItem(target.id, item.id);
  return went;
}

/** "Change" on a chip: the same text to the tier I pick, recorded as my override. */
export async function changeRoute(d: SendDeps, eventId: number, tier: Tier): Promise<SendResult> {
  const c = d.router.change(eventId, tier);
  const target = c.chat ?? (await d.createChat(c.from.projectId, titleFrom(c.text), c.provider));
  const item = d.chats.send(target.id, c.text, []);
  d.router.record({
    fromChatId: c.from.id,
    toChatId: target.id,
    messageId: item.id,
    rule: 'override',
    finalTier: tier,
    provider: c.provider,
    reason: `you changed it to Tier ${tier}`,
    override: true,
  });
  d.chats.refreshItem(target.id, item.id);
  return { chatId: target.id, projectId: target.projectId };
}
