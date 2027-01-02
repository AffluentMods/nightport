// What a question says besides what it wants: whether it can be undone, and why it came up. Every line here has to
// be true for the AI that asks: the saved copies decide the first one (docs/UNDO.md), its own setting the second.
import type { ChatPermissionMode, PermissionRequest, ProviderId, UndoVerdict } from '../../../electron/shared/types';
import { activePermissionOption } from '../chat20/aiPermissions';

export interface UndoWords {
  /** The answer itself, in bold. */
  short: string;
  more: string;
}

/** Tools that only look: there is nothing to undo. */
const LOOKS = new Set(['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'LS', 'NotebookRead']);

export function undoWords(verdict: UndoVerdict, request: Pick<PermissionRequest, 'tool' | 'risk'>): UndoWords | null {
  if (LOOKS.has(request.tool)) return null;
  const files = !request.risk || /^(?:Deletes files|Throws away changes)$/.test(request.risk.label);
  switch (verdict) {
    case 'yes':
      return { short: 'Yes, with Undo.', more: 'Nightport has a copy from before this message.' };
    case 'part':
      return { short: 'Only a part of it.', more: 'Undo has no copy of the rest.' };
    case 'some files':
      return { short: 'Not all of it.', more: "Undo only brings back this project's files that have a copy." };
    case 'no':
      return { short: 'Not with Undo.', more: files ? 'Nightport has no copy of it.' : 'Undo only brings files back.' };
    case 'not files':
      return { short: 'Not with Undo.', more: 'Undo only brings files back.' };
    case 'no copies':
      return { short: 'Not with Undo.', more: 'There are no saved copies for this message.' };
  }
}

/** Why a question came up at all, or null when nobody can say it for sure. */
export function whyWords(
  request: Pick<PermissionRequest, 'risk' | 'mustAsk' | 'mcpServer' | 'browserSite'>,
  provider: ProviderId,
  mode: ChatPermissionMode,
): string | null {
  if (request.mustAsk === 'memory') return 'What every AI knows about you always asks.';
  if (request.mustAsk === 'provider') return 'This AI has a rule of its own to ask you here.';
  if (request.mcpServer) return 'A tool you added asks before its first use.';
  const { label } = activePermissionOption(provider, mode);
  // A risky command can be inside the folder too, so that is only said of the rest.
  if (provider === 'gemini' && !request.risk) return `This chat is on "${label}", and this is outside it.`;
  if (provider === 'claude' && mode === 'default') return `This chat is on "${label}".`;
  if (request.risk?.once) return 'A step like this asks on every setting.';
  if (provider !== 'claude' && provider !== 'gemini') return null;
  return `This chat is on "${label}", and a step like this still asks.`;
}

/** "Skylark, Offline forecasts, 3 minutes ago". */
export function agoWords(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** The sentence under the title, by chats and not by cards: a chat with three questions is one chat. */
export function needsLede(chats: number, others: number, questions = chats): string {
  const parts: string[] = [];
  // The numbers said here add up to the count in the sidebar.
  if (questions > chats)
    parts.push(`${questions} questions from ${chats === 1 ? '1 chat' : `${chats} chats`} wait for an answer`);
  else if (chats) parts.push(chats === 1 ? '1 chat waits for an answer' : `${chats} chats wait for an answer`);
  if (others)
    parts.push(others === 1 ? '1 thing waits for a look from you' : `${others} things wait for a look from you`);
  if (!parts.length) return 'Nothing waits for you.';
  return `${parts.join(', and ')}. ${chats ? 'The rest go on working.' : ''}`.trim();
}

/** "Allowed 3, said no to 1." */
export function answeredLede(allowed: number, denied: number): string {
  const parts = [allowed ? `Allowed ${allowed}` : '', denied ? `said no to ${denied}` : ''].filter(Boolean);
  const all = parts.join(', ');
  return all ? `${all[0]!.toUpperCase()}${all.slice(1)}.` : '';
}
