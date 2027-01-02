// What a chat opens with beside it when another page sends me there: its changes, once, or the phone of a project
// that was set up to show one. What I open and close in the chat itself is the chat's own business.

const PHONE_KEY = 'nightport.phoneBeside';
const once = new Map<number, 'changes' | 'device'>();
/** The chats a phone was shown beside already, while the app runs: one I closed stays closed. */
const shown = new Set<number>();

const phones = (): number[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(PHONE_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((id): id is number => typeof id === 'number') : [];
  } catch {
    return [];
  }
};

/** Whether the chats of this project open with a phone beside them. */
export const phoneBeside = (projectId: number): boolean => phones().includes(projectId);

export function setPhoneBeside(projectId: number, on: boolean): void {
  const rest = phones().filter((id) => id !== projectId);
  localStorage.setItem(PHONE_KEY, JSON.stringify(on ? [...rest, projectId] : rest));
}

/** The next time this chat opens, it shows this beside it. */
export const openBeside = (chatId: number, side: 'changes' | 'device'): void => void once.set(chatId, side);

/** What a chat that opens now shows beside it; null: nothing it was asked to. */
export function besideChat(chatId: number, projectId: number | null): 'changes' | 'device' | null {
  const asked = once.get(chatId);
  if (asked) {
    // Not at once: React may ask a second time for the same opening.
    setTimeout(() => once.delete(chatId));
    return asked;
  }
  if (projectId === null || shown.has(chatId) || !phoneBeside(projectId)) return null;
  setTimeout(() => shown.add(chatId));
  return 'device';
}
