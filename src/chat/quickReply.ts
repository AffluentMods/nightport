import type { ChatSnapshot, QuickAskSubmitResult } from '../../electron/shared/types';

/** What Quick Ask shows of a chat: the answer to my question in it, and what there is to know if there is none. */
export interface QuickReply {
  text: string;
  /** Why it failed, in the model's or Nightport's words. */
  error: string | null;
  /** What it waits for, or that there is no answer. */
  note: string | null;
  /** The model is at work on it now. */
  busy: boolean;
}

/** Where my question is: a message in the chat, or waiting in its queue. Neither when it was taken out of the queue. */
export type Question = Pick<QuickAskSubmitResult, 'messageId' | 'queued' | 'held'>;

export function quickReply(s: ChatSnapshot, { messageId, queued, held }: Question): QuickReply {
  const none = (note: string): QuickReply => ({ text: '', error: null, note, busy: false });
  if (messageId === null) {
    if (queued === null) return none('Your question is no longer waiting in this chat: it was removed or moved.');
    // Out of the queue: on its way in.
    if (!s.queue.some((q) => q.id === queued)) return none('Thinking...');
    if (s.pending.length)
      return none('The chat needs your answer to something else before your question can go in. Open it in Nightport.');
    return none(
      s.busy
        ? 'The chat is still on something else. Your question goes in when that is done.'
        : // A stop, or an error, holds the queue until I say so (ChatManager.sendNext).
          'The chat was stopped, so your question waits in its queue. Open it in Nightport to send it.',
    );
  }
  const messages = s.items.flatMap((i) => (i.type === 'message' ? [i] : []));
  let at = messages.findIndex((m) => m.id === messageId);
  // Not here, though the chat is read back to it: I edited it or sent it again, which makes a new message
  // of it. None of mine since either: it is gone, or the new one is further back than what was read.
  if (at < 0) {
    at = messages.findIndex((m) => m.author === 'affluent' && m.id > messageId);
    if (at < 0 && messages.some((m) => m.id < messageId)) return none('Your question is no longer in this chat.');
  }
  if (messages[at]?.held)
    return none('This chat is paused, so your message waits in it. Open it in Nightport to go on.');
  // What I wrote while the chat was paused goes to the model as one message (ChatManager.sendHeld), so the
  // answer to all of it comes after the last.
  if (held && at >= 0) while (messages[at + 1]?.author === 'affluent') at++;
  // Its answer ends where the next message to the chat begins; from then on, what is live is for that one.
  const next = messages.findIndex((m, i) => i > at && m.author === 'affluent');
  const over = next >= 0;
  const since = messages.slice(at + 1, over ? next : undefined);
  const draft = over ? '' : s.draft;
  const busy = !over && s.busy;
  const answer = since.findLastIndex((m) => m.author !== 'affluent' && m.author !== 'app');
  const failed = since.findLastIndex((m) => m.author === 'app' && m.kind === 'error');
  const text = draft || (since[answer]?.text ?? '');
  const error = failed > answer && !draft ? since[failed]!.text : null;
  const note =
    !over && s.pending.length
      ? 'It needs your answer to go on. Open it in Nightport.'
      : text || error
        ? null
        : busy
          ? 'Thinking...'
          : 'It ended without an answer.';
  return { text, error, note, busy };
}
