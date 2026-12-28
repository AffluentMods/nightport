// Puts an idle chat to sleep: its model session and its terminals close, to free memory. Its files and
// messages stay, and the next message wakes it.
import type { SleepWorktreeResult } from '../electron/shared/types';
import { api, unwrap } from './api';
import { confirmDialog } from './components/ConfirmDialog';

/** What closed, or null when I kept the running terminals after all. */
export async function putToSleep(chatId: number): Promise<SleepWorktreeResult | null> {
  const asked = await unwrap(api.chats.sleepWorktree({ chatId }));
  const n = asked.liveTerminals;
  if (n === 0) return asked;
  const ok = await confirmDialog({
    title: `Close ${n} running ${n === 1 ? 'terminal' : 'terminals'} and put this chat to sleep?`,
    body: "What runs in this chat's terminals is stopped. Its files and messages stay.",
    confirm: 'Close terminals and sleep',
    cancel: 'Keep running',
    danger: true,
  });
  return ok ? unwrap(api.chats.sleepWorktree({ chatId, forceTerminals: true })) : null;
}
