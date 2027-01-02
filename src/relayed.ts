// Messages from other chats, as they went to the model (electron/chat/crew-queue.ts): one on its own, or
// several in one read. Taken apart again, so the transcript shows who said what and leaves out the words
// meant for the model.

export interface Relayed {
  /** "Main flow", or null for a chat that was closed. */
  title: string | null;
  /** The model's name as it was written: "Claude", "ChatGPT" ("Codex" before 2.0). */
  model: string | null;
  chatId: number;
  /** "Dec 22, 10:42 AM", when it was sent (or last changed); null for one that went straight through. */
  at: string | null;
  priority: 'now' | 'normal' | 'later';
  topic: string | null;
  /** My own words to that chat went along with it. */
  goAhead: boolean;
  /** It answers this chat: how the message it answers began ('' when that isn't said). */
  answerTo: string | null;
  text: string;
}

const FROM = '^From the (?:(.{1,40}?) chat "(.*)"|closed chat) \\(chat (\\d+)\\), sent ';
const WHEN =
  '([^(;]+?)(?:, changed ([^(]+?))? \\([^)]*\\)(?:, marked read (now|later))?(?:, topic "([^"]*)")?(, its answer to you)?(?:;.*)?$';
const TOGETHER = new RegExp(FROM + WHEN);
const ALONE = new RegExp(`${FROM}on its own(?: \\([^)]*\\))?(?:, ${WHEN.slice(0, -1)}|(?:;.*)?)$`);
const GO_AHEAD = /^\[[^\]\n]* go-ahead, checked by Nightport: [^\]\n]*\]\n[\s\S]*?\n\[end of [^\]\n]* go-ahead\]\n\n/;
const ANSWERS = /^To your message "([^\n]*)":\n\n/;
const REPLY = /<chat_reply chat_id="\d+"[^>\n]*>\nThis is another model's answer[^\n]*\n\n([\s\S]*?)\n<\/chat_reply>/g;

/** An answer that came back: what it answers and its own words, without the wrapper the model gets. */
export function answerParts(text: string): { to: string; text: string } {
  const to = ANSWERS.exec(text);
  return {
    to: to?.[1] ?? '',
    text: text
      .slice(to?.[0].length ?? 0)
      .replace(REPLY, (_, said: string) => said.replace(/&lt;(\/?chat_reply)/gi, '<$1')),
  };
}

function one(part: string, head: RegExp): Relayed | null {
  const end = part.indexOf(':\n\n');
  const m = end < 0 ? null : head.exec(part.slice(0, end));
  if (!m) return null;
  const body = part.slice(end + 3).trimEnd();
  const words = body.replace(GO_AHEAD, '');
  const answer = m[8] ? answerParts(words) : null;
  return {
    model: m[1] ?? null,
    title: m[2] ?? null,
    chatId: Number(m[3]),
    at: m[5] ?? m[4] ?? null,
    priority: (m[6] as 'now' | 'later' | undefined) ?? 'normal',
    topic: m[7] ?? null,
    goAhead: words !== body,
    answerTo: answer?.to ?? null,
    text: answer?.text ?? words,
  };
}

/**
 * A message that stands as mine in a chat though I didn't write it: from other chats, a reminder, a schedule, or
 * Nightport's own (a huddle, the team's list, a check that ended).
 */
export function sentForMe(text: string): boolean {
  return (
    /^\[?From Nightport\b/.test(text) ||
    /^Scheduled run of "/.test(text) ||
    /^A reminder [^\n]* \(Nightport sent it /.test(text) ||
    relayedMessages(text) !== null
  );
}

/** The messages from other chats that a turn carried, or null for any other text. */
export function relayedMessages(text: string): Relayed[] | null {
  const tag = /^\d+ messages from other chats waited here [^\n]*? marked \[([0-9a-f]{6})\]/.exec(text)?.[1];
  if (!tag) {
    const alone = text.startsWith('From the ') ? one(text, ALONE) : null;
    return alone && [alone];
  }
  const parts = text.split(new RegExp(`^\\[${tag}\\] Message \\d+ of \\d+\\. `, 'm')).slice(1);
  const out = parts.map((p) => one(p, TOGETHER));
  return out.length && out.every((m) => m !== null) ? out : null;
}
