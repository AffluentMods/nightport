// What a chat may do by itself once a phone has given it to another AI: never more than before. Pure.
import { isAutoMode, type ChatPermissionMode, type ProviderId } from '../shared/types';

/** From the one that changes nothing to the one that asks for nothing. */
const LOOSER: readonly ChatPermissionMode[] = ['plan', 'default', 'acceptEdits', 'auto', 'fullAuto'];

export const stricterMode = (a: ChatPermissionMode, b: ChatPermissionMode): ChatPermissionMode =>
  LOOSER.indexOf(a) <= LOOSER.indexOf(b) ? a : b;

/** Said instead of giving the chat to Gemini, which can't be held to looking or asking. */
export const NOT_FROM_PHONE =
  'This chat looks only, or asks you first. Gemini changes files without asking. Give it the chat on your computer.';

/**
 * The loosest mode the chat may have with the AI it goes to, or null when that AI has none strict enough.
 * Only Claude can ask. ChatGPT works without asking unless it only looks, and so does Gemini, which has no such way.
 * The others only answer.
 */
export function modeFromPhone(
  was: { provider: ProviderId; permissionMode: ChatPermissionMode },
  to: ProviderId,
): ChatPermissionMode | null {
  const mode = was.permissionMode;
  if (to === was.provider) return mode;
  if (to !== 'claude' && to !== 'codex' && to !== 'gemini') return 'default';
  const works = was.provider === 'claude' || was.provider === 'codex' || was.provider === 'gemini';
  // Gemini has no way to only look, whatever its chat is set to.
  const looks = !works || (mode === 'plan' && was.provider !== 'gemini');
  const asks = was.provider === 'claude' && !isAutoMode(mode);
  if (looks || asks) return to === 'gemini' ? null : 'plan';
  // ChatGPT on Auto isn't even kept to the project's folder, so nobody gets there from a phone.
  return to === 'claude' && isAutoMode(mode) ? 'auto' : 'default';
}

/** Said instead of making a new Gemini chat where new chats look or ask. */
export const NEW_NOT_FROM_PHONE =
  'New chats here look only, or ask you first. Gemini changes files without asking. Start it on your computer.';

/** Said instead of making a schedule that would do more by itself than a new chat here does. */
export const SCHEDULE_NOT_FROM_PHONE =
  'This would do more without asking than new chats do here. Set it to only look, or make it on your computer.';

/**
 * The loosest mode a chat may have that a phone starts: what new chats start in, as if the phone had made one with
 * Claude and then switched it. Null when that AI has none strict enough.
 */
export const newFromPhone = (newChats: ChatPermissionMode, to: ProviderId): ChatPermissionMode | null =>
  modeFromPhone({ provider: 'claude', permissionMode: newChats }, to);
