// Schedules (d-schedules): everything Nightport will send into a chat later. A schedule a chat or Ask Nightport asked
// for waits here for my answer and never runs before it. Schedules repeat; reminders go once. They go while
// Nightport is open, and one missed while it was closed goes as soon as it opens.
import { useCallback, useEffect, useState } from 'react';
import { cadenceWords, dayAndTime } from '../../electron/shared/schedule-words';
import type { Chat, ReminderInfo, Schedule } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Button, Card, FailedState, Icon, Menu, Page, Section, StateMark, Switch, Tag, confirmDialog } from '../ui';
import { OpenRow } from './library/OpenRow';
import { ReminderDialog } from './schedules/ReminderDialog';
import { REMINDERS_CHANGED, inWords, nextWords } from './schedules/scheduleDraft';
import './SchedulesPage.css';

export interface SchedulesPageProps {
  schedules: Schedule[];
  /** My chats, for a reminder I set myself. */
  chats: Chat[];
  /** The chats with a card that waits for my answer. */
  waitingChatIds: readonly number[];
  /** A chat's title, by its id. */
  chatTitle(chatId: number): string;
  /** A schedule was accepted, changed or removed: read them again. */
  onChanged(): void;
  onNewSchedule(): void;
  onEditSchedule(s: Schedule): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}

export function SchedulesPage({
  schedules,
  chats,
  waitingChatIds,
  chatTitle,
  onChanged,
  onNewSchedule,
  onEditSchedule,
  onOpenChat,
  onError,
}: SchedulesPageProps) {
  const rec = useRedactor();
  const [reminders, setReminders] = useState<ReminderInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [adding, setAdding] = useState(false);
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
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
    const both = () => {
      load();
      onChanged();
    };
    const timer = setInterval(both, 30_000);
    const off = api.chats.onEvent(({ event }) => {
      if (event.kind === 'schedules') both();
    });
    window.addEventListener(REMINDERS_CHANGED, load);
    return () => {
      clearInterval(timer);
      off();
      window.removeEventListener(REMINDERS_CHANGED, load);
    };
  }, [load, onChanged]);

  // A schedule's switch moves the moment I press it, not after the save and reload. It's kept until the list says
  // the same, and dropped if the save fails.
  const [switched, setSwitched] = useState<ReadonlyMap<number, boolean>>(() => new Map());
  useEffect(() => {
    setSwitched((cur) => {
      if (!cur.size) return cur;
      const next = new Map([...cur].filter(([id, on]) => schedules.find((x) => x.id === id)?.enabled !== on));
      return next.size === cur.size ? cur : next;
    });
  }, [schedules]);
  const act = (p: Promise<unknown>) =>
    p
      .then(() => {
        onChanged();
        load();
      })
      .catch(report);
  const setEnabled = (id: number, on: boolean) => {
    setSwitched((cur) => new Map(cur).set(id, on));
    void unwrap(api.schedules.update({ id, enabled: on }))
      .then(() => {
        onChanged();
        load();
      })
      .catch((e: unknown) => {
        setSwitched((cur) => new Map([...cur].filter(([x]) => x !== id)));
        report(e);
      });
  };
  const removeSchedule = async (s: Schedule, title: string, body: string, confirm: string) => {
    if (!(await confirmDialog({ title, body, confirm, danger: true }))) return;
    void act(unwrap(api.schedules.remove({ id: s.id })));
  };

  const asked = schedules.filter((s) => s.waiting);
  const mine = schedules.filter((s) => !s.waiting);

  return (
    <Page
      title="Schedules"
      subtitle="Things your AIs do by themselves, at a time you pick."
      actions={
        <Button kind="main" icon="plus" onClick={onNewSchedule} testId="reminders-new-schedule">
          New schedule
        </Button>
      }
      testId="reminders-pane"
    >
      <Card className="sch-note" testId="schedules-pc-on">
        <Icon name="info" size={17} />
        <p>This computer must be on, with Nightport open. If it was off, the job runs when you come back.</p>
      </Card>

      {asked.length > 0 && (
        <Section
          title="Waiting for your OK"
          description="A chat or Ask Nightport asked for these. None runs until you accept it."
        >
          <div className="sch-asked" data-testid="reminders-waiting">
            {asked.map((s) => (
              <Card key={s.id} padded testId={`schedule-request-${s.id}`}>
                <Tag tone="brand">New suggestion</Tag>
                <p className="sch-what">{rec.name(s.name)}</p>
                <p className="lib-line">
                  {cadenceWords(s.cadence)}, in "{rec.name(chatTitle(s.chatId))}". Asked by{' '}
                  {s.requestedBy === 'assistant' ? 'Ask Nightport' : 'the chat itself'}.
                </p>
                <p className="sch-prompt">{rec.text(s.prompt)}</p>
                <div className="sch-acts">
                  <Button
                    kind="main"
                    size="sm"
                    onClick={() => void act(unwrap(api.schedules.accept({ id: s.id })))}
                    aria-label={`Accept ${rec.name(s.name)}`}
                    testId={`schedule-accept-${s.id}`}
                  >
                    Accept
                  </Button>
                  <Button
                    kind="quiet"
                    size="sm"
                    onClick={() =>
                      void removeSchedule(
                        s,
                        `Decline "${rec.name(s.name)}"?`,
                        'The request is deleted. Whoever asked can ask again.',
                        'Decline',
                      )
                    }
                    aria-label={`No, decline ${rec.name(s.name)}`}
                    testId={`schedule-decline-${s.id}`}
                  >
                    No
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </Section>
      )}

      {mine.length === 0 ? (
        <p className="lib-empty" data-testid="reminders-schedules">
          No schedules yet. Press New schedule and say it in a sentence, for example "Every Monday at 9:00, build the
          app and tell me what broke".
        </p>
      ) : (
        <Card>
          <ul className="lib-rows" aria-label="Schedules" data-testid="reminders-schedules">
            {mine.map((s) => {
              const on = switched.get(s.id) ?? s.enabled;
              const name = rec.name(s.name);
              return (
                <OpenRow
                  key={s.id}
                  icon="clock"
                  title={name}
                  dim={!on}
                  sub={
                    <>
                      {cadenceWords(s.cadence)}. {on ? `Next: ${nextWords(s.nextRunAt, s.cadence, now)}` : 'Paused'}
                      {s.lastRunAt && <span className="sch-last">Last ran: {dayAndTime(s.lastRunAt, now)}</span>}
                      {waitingChatIds.includes(s.chatId) && (
                        <span className="sch-last">
                          <StateMark state="waiting" label="Needs you: it waits at a question" compact />
                        </span>
                      )}
                    </>
                  }
                  onOpen={() => onOpenChat(s.chatId)}
                  testId={`schedule-${s.id}`}
                  controls={
                    <>
                      <Button
                        size="sm"
                        onClick={() => void act(unwrap(api.schedules.runNow({ id: s.id })))}
                        aria-label={`Run ${name} now`}
                        testId={`schedule-run-${s.id}`}
                      >
                        Run now
                      </Button>
                      <Switch
                        checked={on}
                        label={`Run ${name} on its schedule`}
                        onChange={(next) => setEnabled(s.id, next)}
                        testId={`schedule-enabled-${s.id}`}
                      />
                      <Menu
                        label={`More for ${name}`}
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
                                `Stop "${name}" for good?`,
                                'It will not run again. Its chat stays, as an ordinary chat.',
                                'Stop schedule',
                              ),
                          },
                        ]}
                      />
                    </>
                  }
                />
              );
            })}
          </ul>
        </Card>
      )}

      <Section
        title="One-time reminders"
        description="Goes into a chat as a message when the time comes, whether you, that chat or Ask Nightport set it."
        actions={
          <Button
            size="sm"
            icon="plus"
            disabled={chats.length === 0}
            onClick={() => setAdding(true)}
            testId="reminders-new"
          >
            New reminder
          </Button>
        }
      >
        {reminders === null ? (
          failed && <FailedState body="Your reminders could not be read." onRetry={load} />
        ) : reminders.length === 0 ? (
          <p className="lib-empty" data-testid="reminders-list">
            No reminders waiting.
          </p>
        ) : (
          <Card>
            <ul className="lib-rows" aria-label="One-time reminders" data-testid="reminders-list">
              {reminders.map((r) => (
                <OpenRow
                  key={r.id}
                  icon="bell"
                  title={<span className="sch-words">{rec.text(r.text)}</span>}
                  sub={
                    <>
                      {dayAndTime(r.dueAt, now)}
                      {r.dueAt - now < 23 * 3_600_000 && `, ${inWords(r.dueAt, now)}`}, in "{rec.name(r.chatTitle)}"
                      {r.mine && ', set by you'}
                    </>
                  }
                  onOpen={() => onOpenChat(r.chatId)}
                  testId={`reminder-${r.id}`}
                  controls={
                    <Button
                      kind="quiet"
                      size="sm"
                      onClick={() =>
                        void unwrap(api.schedules.stopReminder({ id: r.id }))
                          .then(setReminders)
                          .catch(report)
                      }
                      aria-label={`Cancel the reminder: ${rec.text(r.text).slice(0, 60)}`}
                      testId={`reminder-stop-${r.id}`}
                    >
                      Cancel
                    </Button>
                  }
                />
              ))}
            </ul>
          </Card>
        )}
      </Section>

      {adding && <ReminderDialog chats={chats} onClose={() => setAdding(false)} />}
    </Page>
  );
}
