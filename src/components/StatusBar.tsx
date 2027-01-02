import type { ReactNode } from 'react';
import type { Chat, PlanWindow, UsageSummary } from '../../electron/shared/types';
import { QuietFor } from './Quiet';
import type { ChatActivity } from './Sidebar';
import { lapsed } from '../../electron/chat/crew-usage';
import { useRedactor } from '../recording';
import { Icon } from './Icon';

// What was the status bar, now at the foot of the sidebar as in Claude's app: what every chat is
// doing (only while something is), and the plan's usage under my name.

/** "182K", "1.2M". */
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format;
/** "1.19B", and the whole number for a tooltip. Made once: making one is slow, and this redraws often. */
const compact2 = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format;
const whole = new Intl.NumberFormat('en-US').format;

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
  huddles,
  checking,
  onOpenChat,
  onOpenTasks,
  onOpenChecks,
}: {
  activity: Record<number, ChatActivity>;
  chats: Chat[];
  /** Claude Code tasks running now (shell commands, subagents), across chats. */
  tasksRunning: number;
  /** Huddles that are talking. */
  huddles: number;
  /** The name of the game whose checks run. */
  checking: string | null;
  onOpenChat(chatId: number): void;
  onOpenTasks(): void;
  onOpenChecks(): void;
}) {
  const r = useRedactor();
  const entries = Object.entries(activity).map(([id, a]) => ({ id: Number(id), ...a }));
  const waiting = entries.filter((e) => e.waiting > 0);
  const working = entries.filter((e) => e.busy && e.waiting === 0 && !e.quiet);
  const quiet = entries.filter((e) => e.quiet && e.waiting === 0);
  const titleOf = (id: number) => {
    const title = chats.find((c) => c.id === id)?.title;
    return title ? r.name(title) : 'A chat';
  };
  const first = waiting[0];
  const going = working.length > 0 || tasksRunning > 0 || huddles > 0;
  const silent = quiet[0];
  if (!first && !silent && !going && !checking)
    return (
      <span className="status-quiet" data-testid="status-quiet">
        <span className="dot idle" aria-hidden="true" />
        Nothing running
      </span>
    );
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
      {silent && (
        <button
          type="button"
          className="status-item warn"
          onClick={() => onOpenChat(silent.id)}
          title={`Open ${titleOf(silent.id)}`}
          data-testid="status-quiet-chat"
        >
          <span className="label">
            {quiet.length === 1 ? (
              <>
                {titleOf(silent.id)}: <QuietFor since={silent.quiet!} />
              </>
            ) : (
              `Nothing new from ${quiet.length} chats for long`
            )}
          </span>
        </button>
      )}
      {going && (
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
              huddles === 1 ? '1 talk going' : huddles > 1 ? `${huddles} talks going` : '',
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
        </button>
      )}
      {checking && (
        <button
          type="button"
          className="status-item"
          onClick={onOpenChecks}
          title="Open its Checks page"
          data-testid="status-checking"
        >
          <span className="dot busy" aria-hidden="true" />
          <span className="label">Checking {r.name(checking)}</span>
        </button>
      )}
    </div>
  );
}

/**
 * Above my name: the plan's fullest window, as words and a meter. Opens Usage. Nothing without a
 * reading: today's tokens are under my name already.
 */
export function UsageLine({ usage, onOpenUsage }: { usage: UsageSummary | null; onOpenUsage(): void }) {
  const r = useRedactor();
  if (!usage) return null;
  const top = fullest(usage);
  if (!top) return null;
  const today = `Today ${compact(usage.today.inputTokens + usage.today.outputTokens)} tokens`;
  // With more than one account, the account's name says whose plan it is: "Work: 61% of 5 hours".
  const plan = `${usage.account ? `${r.name(usage.account)}:` : 'Claude plan'} ${Math.round(top.usedPercent)}% of ${windowWords(top)}`;
  const tone = top.usedPercent >= 95 ? 'is-danger' : top.usedPercent >= 80 ? 'is-warn' : '';
  return (
    <button
      type="button"
      className="profile-usage"
      onClick={onOpenUsage}
      title={`${today}. ${plan}. Open Account & Usage.`}
      data-testid="status-usage"
    >
      <span className={tone}>{plan}</span>
      <span className="plan-meter" aria-hidden="true">
        <span className={tone} style={{ width: `${Math.min(100, Math.max(2, Math.round(top.usedPercent)))}%` }} />
      </span>
    </button>
  );
}

/** Under my name in the sidebar: today's tokens, across every chat. */
export function TodayTokens({ usage }: { usage: UsageSummary | null }) {
  if (!usage) return null;
  const n = usage.today.inputTokens + usage.today.outputTokens;
  return (
    // Short, so it stays on one line under my name ("1.19B tokens today"); the exact number is in
    // the tooltip.
    <span className="profile-usage" title={`${whole(n)} tokens used today`} data-testid="profile-today">
      {compact2(n)} tokens today
    </span>
  );
}

/**
 * The window's status bar, along the bottom: what the chats are doing on the left (a button to the
 * chat that waits, or to Tasks), the open chat's branch, and on the right the project's profile.
 */
export function AppStatusBar({
  status,
  branch,
  profile,
}: {
  status: ReactNode;
  branch: string | null;
  profile: string | null;
}) {
  const r = useRedactor();
  return (
    <footer className="app-statusbar" data-testid="app-statusbar">
      <div className="app-statusbar-left">
        {status}
        {branch && (
          <span className="status-branch" title={`Branch ${r.name(branch)}`} data-testid="status-branch">
            <Icon name="branch" size={13} />
            <span className="mono">{r.name(branch)}</span>
          </span>
        )}
      </div>
      <div className="app-statusbar-right">
        {profile && (
          <span className="status-profile" data-testid="status-profile">
            {profile}
          </span>
        )}
      </div>
    </footer>
  );
}
