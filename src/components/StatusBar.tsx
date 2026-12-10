import type { Chat, PlanWindow, UsageSummary } from '../../electron/shared/types';
import type { ChatActivity } from './Sidebar';
import { lapsed } from '../../electron/chat/crew-usage';

// What was the status bar, now at the foot of the sidebar as in Claude's app: what every chat is
// doing (only while something is), and the plan's usage under my name.

/** "182K", "1.2M". */
const compact = (n: number) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** The plan window closest to its limit; a window whose reset time has passed since the reading doesn't count. */
const fullest = (u: UsageSummary | null, now = Date.now()): PlanWindow | null =>
  u?.plan?.available
    ? u.plan.windows
        .filter((w) => !lapsed(w, now))
        .reduce<PlanWindow | null>((a, w) => (!a || w.usedPercent > a.usedPercent ? w : a), null)
    : null;

const windowWords = (w: PlanWindow) =>
  w.id === 'five_hour' ? '5 hours' : w.id === 'seven_day' ? 'the week' : w.label.replace('Weekly, ', 'the week for ');

/** A chat waiting for my OK, and what's working, as buttons; nothing when all is quiet. */
export function SidebarStatus({
  activity,
  chats,
  tasksRunning,
  onOpenChat,
  onOpenTasks,
}: {
  activity: Record<number, ChatActivity>;
  chats: Chat[];
  /** Claude Code tasks running now (shell commands, subagents), across chats. */
  tasksRunning: number;
  onOpenChat(chatId: number): void;
  onOpenTasks(): void;
}) {
  const entries = Object.entries(activity).map(([id, a]) => ({ id: Number(id), ...a }));
  const waiting = entries.filter((e) => e.waiting > 0);
  const working = entries.filter((e) => e.busy && e.waiting === 0);
  const titleOf = (id: number) => chats.find((c) => c.id === id)?.title ?? 'A chat';
  const first = waiting[0];
  if (!first && working.length === 0 && tasksRunning === 0) return null;
  return (
    <div className="sidebar-status" data-testid="statusbar">
      {first && (
        <button
          type="button"
          className="status-item warn"
          onClick={() => onOpenChat(first.id)}
          title={`Open ${titleOf(first.id)}`}
          data-testid="status-waiting"
        >
          <span className="dot waiting" aria-hidden="true" />
          <span className="label">
            {waiting.length === 1 ? `${titleOf(first.id)} needs your OK` : `${waiting.length} chats need your OK`}
          </span>
        </button>
      )}
      {(working.length > 0 || tasksRunning > 0) && (
        <button
          type="button"
          className="status-item"
          onClick={onOpenTasks}
          title="Open Tasks: what's running in every chat"
          data-testid="status-working"
        >
          <span className="dot busy" aria-hidden="true" />
          <span className="label">
            {[
              working.length === 1
                ? `${titleOf(working[0]!.id)} is working`
                : working.length > 1
                  ? `${working.length} chats are working`
                  : '',
              tasksRunning === 1 ? '1 task running' : tasksRunning > 1 ? `${tasksRunning} tasks running` : '',
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
        </button>
      )}
    </div>
  );
}

/** Under my name: the Claude plan's fullest window, or today's tokens. Opens Usage. */
export function UsageLine({ usage, onOpenUsage }: { usage: UsageSummary | null; onOpenUsage(): void }) {
  if (!usage) return null;
  const top = fullest(usage);
  const today = `Today ${compact(usage.today.inputTokens + usage.today.outputTokens)} tokens`;
  // With more than one account, the account's name says whose plan it is: "Work: 61% of 5 hours".
  const plan = top
    ? `${usage.account ? `${usage.account}:` : 'Claude plan'} ${Math.round(top.usedPercent)}% of ${windowWords(top)}`
    : null;
  return (
    <button
      type="button"
      className="profile-usage"
      onClick={onOpenUsage}
      title={`${today}${plan ? `. ${plan}` : ''}. Open Account & Usage.`}
      data-testid="status-usage"
    >
      {top ? (
        <span className={top.usedPercent >= 95 ? 'is-danger' : top.usedPercent >= 80 ? 'is-warn' : ''}>{plan}</span>
      ) : (
        today
      )}
    </button>
  );
}
