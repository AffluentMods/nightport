import { useCallback, useEffect, useState } from 'react';
import type { ReminderInfo, Schedule, ScheduleCadence } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { Menu } from './Menu';
import './reminders.css';

// Reminders: everything Nightport will send into a chat later, in one place. A schedule a chat or
// the assistant asked for waits here for my answer and never runs before it. Schedules repeat (a
// day, a week, a month); reminders go once. Any of them can be stopped here. They go while
// Nightport is open, and one missed while it was closed goes as soon as it opens.

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** "Every month on the 1st at 9:00 AM". */
function cadenceWords(c: ScheduleCadence): string {
  const time = new Date(2000, 0, 1, c.hour, c.minute).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  if (c.every === 'day') return `Every day at ${time}`;
  if (c.every === 'week') return `Every ${WEEKDAYS[c.weekday ?? 1]} at ${time}`;
  return `Every month on the ${ordinal(Math.min(28, Math.max(1, c.day ?? 1)))} at ${time}`;
}

/** "in 12 minutes", "in 3 hours", "tomorrow", "overdue". */
function inWords(at: number, now: number): string {
  const min = Math.round((at - now) / 60_000);
  if (min <= 0) return 'due now';
  if (min < 60) return `in ${min} ${min === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

const when = (t: number) =>
  new Date(t).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export function RemindersPane({
  schedules,
  chatTitle,
  onChanged,
  onNewSchedule,
  onEditSchedule,
  onOpenChat,
  onError,
}: {
  schedules: Schedule[];
  /** A chat's title, by its id. */
  chatTitle(chatId: number): string;
  /** A schedule was accepted, changed or removed: read them again. */
  onChanged(): void;
  onNewSchedule(): void;
  onEditSchedule(s: Schedule): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}) {
  const [reminders, setReminders] = useState<ReminderInfo[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  const load = useCallback(() => {
    unwrap(api.schedules.reminders()).then(setReminders).catch(report);
    setNow(Date.now());
  }, [report]);

  // Read again when one is set, asked for or sent, and every half minute for the times.
  useEffect(() => {
    load();
    const timer = setInterval(() => {
      load();
      onChanged();
    }, 30_000);
    const off = api.chats.onEvent(({ event }) => {
      if (event.kind === 'schedules') {
        load();
        onChanged();
      }
    });
    return () => {
      clearInterval(timer);
      off();
    };
  }, [load, onChanged]);

  const act = (p: Promise<unknown>) =>
    void p
      .then(() => {
        onChanged();
        load();
      })
      .catch(report);

  const removeSchedule = async (s: Schedule, title: string, body: string, confirm: string) => {
    if (!(await confirmDialog({ title, body, confirm, danger: true }))) return;
    act(unwrap(api.schedules.remove({ id: s.id })));
  };

  const waiting = schedules.filter((s) => s.waiting);
  const mine = schedules.filter((s) => !s.waiting);
  const nothing = waiting.length === 0 && mine.length === 0 && (reminders?.length ?? 0) === 0;

  return (
    <section className="settings reminders" data-testid="reminders-pane">
      <div className="page">
        <h1>Reminders</h1>
        <p className="page-intro">
          What Nightport will send into a chat later: schedules that repeat, and reminders that go once. They go while
          Nightport is open; one missed while it was closed goes as soon as it opens.
        </p>

        {waiting.length > 0 && (
          <>
            <h2>
              Waiting for your OK <span className="count">{waiting.length}</span>
            </h2>
            <p className="small-label">A chat or Ask Nightport asked for these. None runs until you accept it.</p>
            <div className="set-card" data-testid="reminders-waiting">
              {waiting.map((s) => (
                <div key={s.id} className="rem-row" data-testid={`schedule-request-${s.id}`}>
                  <span className="rem-tile ask" aria-hidden="true">
                    <Icon name="clock" size={16} />
                  </span>
                  <div className="rem-text">
                    <strong>{s.name}</strong>
                    <span className="rem-line">
                      <span>{cadenceWords(s.cadence)}</span>
                      <span>in "{chatTitle(s.chatId)}"</span>
                      <span>asked by {s.requestedBy === 'assistant' ? 'Ask Nightport' : 'the chat itself'}</span>
                    </span>
                    <p className="rem-body">{s.prompt}</p>
                  </div>
                  <div className="rem-ctl">
                    <button
                      type="button"
                      className="small"
                      onClick={() => act(unwrap(api.schedules.accept({ id: s.id })))}
                      data-testid={`schedule-accept-${s.id}`}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => act(unwrap(api.schedules.remove({ id: s.id })))}
                      data-testid={`schedule-decline-${s.id}`}
                    >
                      Not now
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="rem-head">
          <h2>
            Schedules <span className="count">{mine.length}</span>
          </h2>
          <button
            type="button"
            className="secondary small"
            onClick={onNewSchedule}
            data-testid="reminders-new-schedule"
          >
            <Icon name="plus" size={14} />
            New schedule
          </button>
        </div>
        <p className="small-label">Each sends its instructions into its own chat, so a run sees the ones before.</p>
        <div className="set-card" data-testid="reminders-schedules">
          {mine.length === 0 && <div className="set-note">No schedules yet.</div>}
          {mine.map((s) => (
            <div key={s.id} className={`rem-row${s.enabled ? '' : ' off'}`} data-testid={`schedule-${s.id}`}>
              <span className="rem-tile" aria-hidden="true">
                <Icon name="refresh" size={16} />
              </span>
              <div className="rem-text">
                <strong>{s.name}</strong>
                <span className="rem-line">
                  <span>{cadenceWords(s.cadence)}</span>
                  <span>in "{chatTitle(s.chatId)}"</span>
                  <span>{s.enabled ? `next ${when(s.nextRunAt)}` : 'paused'}</span>
                  {s.lastRunAt && <span>last ran {when(s.lastRunAt)}</span>}
                </span>
              </div>
              <div className="rem-ctl">
                <input
                  type="checkbox"
                  role="switch"
                  className="switch"
                  checked={s.enabled}
                  aria-label={`Run ${s.name} on its schedule`}
                  onChange={(e) => act(unwrap(api.schedules.update({ id: s.id, enabled: e.target.checked })))}
                  data-testid={`schedule-enabled-${s.id}`}
                />
                <Menu
                  label={`More for ${s.name}`}
                  testId={`schedule-menu-${s.id}`}
                  items={[
                    { id: 'open', label: 'Open its chat', icon: 'chevronRight', run: () => onOpenChat(s.chatId) },
                    {
                      id: 'run',
                      label: 'Run it now',
                      icon: 'play',
                      testId: 'schedule-run',
                      run: () => act(unwrap(api.schedules.runNow({ id: s.id }))),
                    },
                    { id: 'edit', label: 'Change it', icon: 'pencil', run: () => onEditSchedule(s) },
                    {
                      id: 'remove',
                      label: 'Stop for good',
                      icon: 'trash',
                      danger: true,
                      separatorBefore: true,
                      testId: 'schedule-remove',
                      run: () =>
                        void removeSchedule(
                          s,
                          `Stop "${s.name}" for good?`,
                          'It will not run again. Its chat stays, as an ordinary chat.',
                          'Stop schedule',
                        ),
                    },
                  ]}
                />
              </div>
            </div>
          ))}
        </div>

        <h2>
          Reminders <span className="count">{reminders?.length ?? 0}</span>
        </h2>
        <p className="small-label">
          Set by a chat for itself, or by Ask Nightport for a chat: its text goes into that chat as a message when the
          time comes.
        </p>
        <div className="set-card" data-testid="reminders-list">
          {reminders === null ? (
            <div className="set-note">Loading...</div>
          ) : reminders.length === 0 ? (
            <div className="set-note">No reminders waiting.</div>
          ) : (
            reminders.map((r) => (
              <div key={r.id} className="rem-row" data-testid={`reminder-${r.id}`}>
                <span className="rem-tile" aria-hidden="true">
                  <Icon name="clock" size={16} />
                </span>
                <div className="rem-text">
                  <strong>
                    {inWords(r.dueAt, now)}, at {when(r.dueAt)}
                  </strong>
                  <span className="rem-line">
                    <span>in "{r.chatTitle}"</span>
                  </span>
                  <p className="rem-body">{r.text}</p>
                </div>
                <div className="rem-ctl">
                  <button type="button" className="secondary small" onClick={() => onOpenChat(r.chatId)}>
                    Open chat
                  </button>
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() =>
                      void unwrap(api.schedules.stopReminder({ id: r.id }))
                        .then(setReminders)
                        .catch(report)
                    }
                    data-testid={`reminder-stop-${r.id}`}
                  >
                    Stop
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {nothing && (
          <p className="small-label rem-hint">
            To make one, ask a chat ("remind yourself in 20 minutes to check the build") or Ask Nightport ("every Monday
            at 9, have the Docks chat report what changed").
          </p>
        )}
      </div>
    </section>
  );
}
