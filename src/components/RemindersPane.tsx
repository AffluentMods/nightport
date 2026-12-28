import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Chat, Project, ReminderInfo, Schedule } from '../../electron/shared/types';
import { MAX_AHEAD_DAYS, cadenceWords, dayAndTime, readWhen } from '../../electron/shared/schedule-words';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { confirmDialog } from './ConfirmDialog';
import { Icon, ModelIcon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { Menu } from './Menu';
import './reminders.css';
import type { SchedulePreset } from './ScheduleDialog';
import { useLoadingPhase } from './loadingPhase';
import { Select } from './Select';

// Schedules: everything Nightport will send into a chat later, in one place. One box takes it in plain words
// (read on this PC, by fixed rules) and opens the right form filled in. A schedule a chat or the assistant asked
// for waits here for my answer and never runs before it. Schedules repeat; reminders go once. Any of them can be
// stopped here. They go while Nightport is open, and one missed while it was closed goes as soon as it opens.

/** One click puts it in the box, to change or add. */
const EXAMPLES: { label: string; line: string }[] = [
  {
    label: 'Morning summary',
    line: 'Every weekday at 9:00 AM, tell me in a few lines what changed since yesterday, what is unfinished and what looks broken',
  },
  {
    label: 'Nightly tests',
    line: 'Every night at 11:00 PM, run the tests and the linter, and tell me only what fails, with the file and line',
  },
  { label: 'Check a build in 20 minutes', line: 'In 20 minutes, check whether the build passed' },
];

/** What a date and time box holds: local, to the minute. */
const localValue = (t: number) => {
  const d = new Date(t);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** "in 12 minutes", "in 3 hours", "due now". */
function inWords(at: number, now: number): string {
  const min = Math.round((at - now) / 60_000);
  if (min <= 0) return 'due now';
  if (min < 60) return `in ${min} ${min === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.round(min / 60);
  return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

export function RemindersPane({
  schedules,
  chats,
  projects,
  chatTitle,
  onChanged,
  onNewSchedule,
  onEditSchedule,
  onOpenChat,
  onError,
}: {
  schedules: Schedule[];
  /** My chats, for a reminder I set myself. */
  chats: Chat[];
  projects: Project[];
  /** A chat's title, by its id. */
  chatTitle(chatId: number): string;
  /** A schedule was accepted, changed or removed: read them again. */
  onChanged(): void;
  /** A new schedule, from scratch or from a quick-start that fills it in for me to edit. */
  onNewSchedule(preset?: SchedulePreset, projectId?: number): void;
  onEditSchedule(s: Schedule): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [reminders, setReminders] = useState<ReminderInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const remindersPhase = useLoadingPhase(reminders === null && !failed);
  const [now, setNow] = useState(() => Date.now());
  /** The form for a reminder I set myself, when it's open. */
  const [draft, setDraft] = useState<{ chatId: number | null; at: number; text: string } | null>(null);
  /** The box: when and what, in my words, and what it was read as. */
  const [line, setLine] = useState('');
  const read = useMemo(() => readWhen(line, new Date(now)), [line, now]);
  /** Why the box couldn't be added, from pressing Add until I write on. */
  const [refused, setRefused] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (draft) form.current?.scrollIntoView({ block: 'nearest' });
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft === null]);
  const add = () => {
    const r = readWhen(line);
    if (r.kind === 'unclear') {
      setRefused(true);
      box.current?.focus();
      return;
    }
    if (r.kind === 'once') setDraft({ chatId: chats[0]?.id ?? null, at: r.at, text: r.task });
    else {
      // A project I named goes in the form. The longest name first, so "Harbor Game" beats "Harbor".
      const said = ` ${r.task.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
      const named = [...projects]
        .sort((a, b) => b.name.length - a.name.length)
        .find((p) =>
          said.includes(
            ` ${p.name
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim()} `,
          ),
        );
      onNewSchedule({ name: r.name, prompt: r.task, cadence: r.cadence }, named?.id);
    }
    setLine('');
    setRefused(false);
  };
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  // A schedule's switch moves the moment I click it, not after the save and reload (it used to
  // spring back until then). It's kept until the list says the same, and dropped if the save fails.
  const [switched, setSwitched] = useState<Map<number, boolean>>(() => new Map());
  useEffect(() => {
    setSwitched((cur) => {
      if (!cur.size) return cur;
      const next = new Map([...cur].filter(([id, on]) => schedules.find((x) => x.id === id)?.enabled !== on));
      return next.size === cur.size ? cur : next;
    });
  }, [schedules]);
  const setEnabled = (id: number, on: boolean) => {
    setSwitched((cur) => new Map(cur).set(id, on));
    void unwrap(api.schedules.update({ id, enabled: on }))
      .then(() => {
        onChanged();
        load();
      })
      .catch((e: unknown) => {
        setSwitched((cur) => {
          const next = new Map(cur);
          next.delete(id);
          return next;
        });
        report(e);
      });
  };
  const load = useCallback(() => {
    unwrap(api.schedules.reminders())
      .then((list) => {
        setReminders(list);
        setFailed(false);
      })
      .catch((e: unknown) => {
        setFailed(true);
        report(e);
      });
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
  const providerOf = (chatId: number) => chats.find((c) => c.id === chatId)?.provider;

  return (
    <section className="settings reminders" data-testid="reminders-pane">
      <div className="page">
        <h1>Schedules</h1>
        <p className="page-intro">
          What Nightport will send into a chat later. It goes while Nightport is open; one missed while it was closed
          goes as soon as it opens.
        </p>

        <form
          className="rem-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <div className="rem-add-box">
            <input
              ref={box}
              className="text-input"
              value={line}
              maxLength={2000}
              aria-label="New schedule or reminder, in your own words"
              aria-describedby="rem-read"
              placeholder="Every Monday at 9:00, build the app and tell me what broke"
              onChange={(e) => {
                setLine(e.target.value);
                setRefused(false);
              }}
              data-testid="schedule-line"
            />
            <button type="submit" disabled={!line.trim()} data-testid="schedule-line-add">
              Add
            </button>
          </div>
          <p
            id="rem-read"
            className={`rem-read${refused ? ' is-warn' : ''}`}
            role="status"
            data-testid="schedule-line-read"
          >
            {!line.trim() ? (
              'Say when and what. You check it before anything is saved.'
            ) : read.kind === 'repeat' ? (
              <>
                <Icon name="refresh" size={14} />
                Repeats: {cadenceWords(read.cadence)}
              </>
            ) : read.kind === 'once' ? (
              <>
                <Icon name="clock" size={14} />
                Once: {dayAndTime(read.at, now)}
              </>
            ) : (
              read.why
            )}
          </p>
          <span className="rem-pills" role="group" aria-label="Examples">
            {EXAMPLES.map((x) => (
              <button
                key={x.label}
                type="button"
                className="rem-pill"
                onClick={() => {
                  setLine(x.line);
                  setRefused(false);
                  box.current?.focus();
                }}
              >
                {x.label}
              </button>
            ))}
          </span>
        </form>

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
                    <strong>{rec.name(s.name)}</strong>
                    <span className="rem-line">
                      <span>{cadenceWords(s.cadence)}</span>
                      <span>in "{rec.name(chatTitle(s.chatId))}"</span>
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
                      onClick={() =>
                        void removeSchedule(
                          s,
                          `Decline "${rec.name(s.name)}"?`,
                          'The request is deleted. Whoever asked can ask again.',
                          'Decline',
                        )
                      }
                      data-testid={`schedule-decline-${s.id}`}
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="rem-lists">
          <div className="rem-col">
            <div className="rem-head">
              <h2>
                Repeating <span className="count">{mine.length}</span>
              </h2>
              <button
                type="button"
                className="secondary small"
                onClick={() => onNewSchedule()}
                data-testid="reminders-new-schedule"
              >
                <Icon name="plus" size={14} />
                New schedule
              </button>
            </div>
            <p className="small-label">Each has its own chat, so a run sees what the ones before it found.</p>
            <div className="set-card" data-testid="reminders-schedules">
              {mine.length === 0 && <div className="set-note">No schedules yet. Write one in the box above.</div>}
              {mine.map((s) => (
                <div key={s.id} className={`rem-row${s.enabled ? '' : ' off'}`} data-testid={`schedule-${s.id}`}>
                  <span className="rem-tile" aria-hidden="true">
                    {providerOf(s.chatId) ? (
                      <ModelIcon provider={providerOf(s.chatId)!} size={16} />
                    ) : (
                      <Icon name="refresh" size={16} />
                    )}
                  </span>
                  <div className="rem-text">
                    <strong>{rec.name(s.name)}</strong>
                    <span className="rem-line">
                      <span>{cadenceWords(s.cadence)}</span>
                      <span>
                        {(switched.get(s.id) ?? s.enabled) ? `Next: ${dayAndTime(s.nextRunAt, now)}` : 'Paused'}
                      </span>
                      {s.lastRunAt && <span>Last ran: {dayAndTime(s.lastRunAt, now)}</span>}
                    </span>
                  </div>
                  <div className="rem-ctl">
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => act(unwrap(api.schedules.runNow({ id: s.id })))}
                      data-testid={`schedule-run-${s.id}`}
                    >
                      Run now
                    </button>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={switched.get(s.id) ?? s.enabled}
                      aria-label={`Run ${rec.name(s.name)} on its schedule`}
                      onChange={(e) => setEnabled(s.id, e.target.checked)}
                      data-testid={`schedule-enabled-${s.id}`}
                    />
                    <Menu
                      label={`More for ${rec.name(s.name)}`}
                      testId={`schedule-menu-${s.id}`}
                      items={[
                        { id: 'open', label: 'Open its chat', icon: 'chevronRight', run: () => onOpenChat(s.chatId) },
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
                              `Stop "${rec.name(s.name)}" for good?`,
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
          </div>
          <div className="rem-col">
            <div className="rem-head">
              <h2>
                One-time reminders <span className="count">{reminders?.length ?? 0}</span>
              </h2>
              <button
                type="button"
                className="secondary small"
                disabled={chats.length === 0 || draft !== null}
                onClick={() => setDraft({ chatId: chats[0]?.id ?? null, at: Date.now() + 30 * 60_000, text: '' })}
                data-testid="reminders-new"
              >
                <Icon name="plus" size={14} />
                New reminder
              </button>
            </div>
            <p className="small-label">
              Goes into a chat as a message when the time comes, whether you, that chat or Ask Nightport set it.
            </p>
            {draft && (
              <form
                ref={form}
                className="set-card rem-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (draft.chatId === null || !draft.text.trim()) return;
                  void unwrap(
                    api.schedules.addReminder({
                      chatId: draft.chatId,
                      at: draft.at,
                      text: draft.text.trim(),
                    }),
                  )
                    .then((list) => {
                      setReminders(list);
                      setDraft(null);
                    })
                    .catch(report);
                }}
                data-testid="reminder-form"
              >
                <div className="rem-form-row">
                  <label>
                    <span>Chat</span>
                    <Select
                      value={draft.chatId ?? ''}
                      onChange={(e) => setDraft({ ...draft, chatId: Number(e.target.value) })}
                      data-testid="reminder-chat"
                    >
                      {chats.map((c) => (
                        <option key={c.id} value={c.id}>
                          {rec.name(c.title)}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label>
                    <span>When</span>
                    <input
                      type="datetime-local"
                      className="text-input"
                      required
                      value={localValue(draft.at)}
                      min={localValue(now)}
                      max={localValue(now + MAX_AHEAD_DAYS * 86_400_000)}
                      onChange={(e) => {
                        const t = new Date(e.target.value).getTime();
                        if (Number.isFinite(t)) setDraft({ ...draft, at: t });
                      }}
                      data-testid="reminder-when"
                    />
                  </label>
                </div>
                <label className="rem-form-text">
                  <span>What to tell it then</span>
                  <textarea
                    className="text-input"
                    rows={2}
                    autoFocus={!draft.text}
                    maxLength={2000}
                    value={draft.text}
                    placeholder="Check whether the build passed, and tell me."
                    onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                    data-testid="reminder-text"
                  />
                </label>
                <div className="rem-form-acts">
                  <button type="button" className="secondary small" onClick={() => setDraft(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="small" disabled={!draft.text.trim()} data-testid="reminder-save">
                    Set reminder
                  </button>
                </div>
              </form>
            )}
            <div className="set-card" data-testid="reminders-list">
              {reminders === null && failed ? (
                <LoadFailed what="your reminders" onRetry={load} />
              ) : reminders === null || remindersPhase !== 'ready' ? (
                remindersPhase === 'loader' ? (
                  <div className="set-note">Loading…</div>
                ) : null
              ) : reminders.length === 0 ? (
                <div className="set-note">No reminders waiting.</div>
              ) : (
                reminders.map((r) => (
                  <div key={r.id} className="rem-row" data-testid={`reminder-${r.id}`}>
                    <span className="rem-tile" aria-hidden="true">
                      <Icon name="clock" size={16} />
                    </span>
                    <div className="rem-text">
                      <strong className="rem-what">{r.text}</strong>
                      <span className="rem-line">
                        <span>
                          {dayAndTime(r.dueAt, now)}
                          {r.dueAt - now < 23 * 3_600_000 && `, ${inWords(r.dueAt, now)}`}
                        </span>
                        <span>in "{rec.name(r.chatTitle)}"</span>
                        {r.mine && <span>set by you</span>}
                      </span>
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
                        Cancel
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
