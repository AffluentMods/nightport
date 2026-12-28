// Home's right column: what is being worked on now, and what runs on its own next. Neither: no column.
import type { CityWorkChat, Schedule } from '../../electron/shared/types';
import { useRedactor } from '../recording';
import { ChatMark } from './ChatMark';
import { Icon } from './Icon';

/** "Today at 2:30 PM", "Tomorrow at 9:00 AM", "Mon, Jan 4 at 9:00 AM". */
export function comingWords(at: number, now = Date.now()): string {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(at) - day(now)) / 864e5);
  const time = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (days <= 0) return `Today at ${time}`;
  if (days === 1) return `Tomorrow at ${time}`;
  const date = new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${date} at ${time}`;
}

export function HomeSide({
  working,
  coming,
  projectName,
  onOpenChat,
  onOpenSchedules,
}: {
  working: readonly CityWorkChat[];
  coming: readonly Schedule[];
  projectName(id: number): string;
  onOpenChat(id: number): void;
  onOpenSchedules(): void;
}) {
  const r = useRedactor();
  if (!working.length && !coming.length) return null;
  const next = [...coming].sort((a, b) => a.nextRunAt - b.nextRunAt).slice(0, 3);
  return (
    <aside className="hm-side" aria-label="Working now and coming up">
      {working.length > 0 && (
        <section className="hm-section" data-testid="home-working">
          <div className="hm-section-head">
            <h2>Working now</h2>
          </div>
          <ul className="hm-card hm-list">
            {working.slice(0, 5).map((c) => (
              <li key={c.id}>
                <button type="button" className="hm-row" onClick={() => onOpenChat(c.id)}>
                  <ChatMark chat={c} />
                  <span className="hm-row-text">
                    <span className="hm-row-title">
                      <strong>{r.name(c.title)}</strong>
                    </span>
                    <span className="hm-row-sub">{r.name(projectName(c.projectId))}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {next.length > 0 && (
        <section className="hm-section" data-testid="home-coming">
          <div className="hm-section-head">
            <h2>Coming up</h2>
            <button type="button" className="hm-link" onClick={onOpenSchedules}>
              All schedules
            </button>
          </div>
          <ul className="hm-card hm-list">
            {next.map((s) => (
              <li key={s.id}>
                <button type="button" className="hm-row" onClick={() => onOpenChat(s.chatId)}>
                  <Icon name="clock" size={15} />
                  <span className="hm-row-text">
                    <span className="hm-row-title">
                      <strong>{r.name(s.name)}</strong>
                    </span>
                    <span className="hm-row-sub">{comingWords(s.nextRunAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
