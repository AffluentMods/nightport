// A team at work (electron/chat/teams.ts): a strip over the message box of its chats, and its board on the
// Crew page, where I pause it, change who is on it and end it.
import { useEffect, useState } from 'react';
import { PermissionCard } from './PermissionCard';
import type { PendingCards, Chat, Result, Team } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useModelChoices } from '../modelChoices';
import { useRedactor } from '../recording';
import {
  MAX_BUILDERS,
  PAUSED,
  canJoin,
  inOrder,
  isOpenTask,
  loadTeams,
  planWords,
  taskWords,
  teamOf,
  teamTally,
  toSeat,
  useTeams,
  type SeatKey,
} from '../teams';
import type { TrioAccount } from '../../electron/chat/trio';
import { confirmDialog } from './ConfirmDialog';
import { ChatMark, useModelName } from './ChatMark';
import { ProofEvidence, useGameProofs } from './GameProofs';
import { Icon } from './Icon';
import { Menu, type MenuItem } from './Menu';
import { evidenceWords, proofOfTask } from './proofMatch';
import { SeatSelect } from './TeamSetup';
import './team.css';

type ChatsById = ReadonlyMap<number, Chat>;

/** What a chat on a team is called there: its job, else its title. */
const useNames = (team: Team | null, chats: ChatsById) => {
  const r = useRedactor();
  return (id: number | null) => {
    if (id === null) return null;
    const c = chats.get(id);
    return c ? team?.jobs[id]?.name || c.teamRoleName?.trim() || r.name(c.title) : `Chat ${id}`;
  };
};

function PausedLine({ team, leadBusy = false, onGoOn }: { team: Team; leadBusy?: boolean; onGoOn(): void }) {
  if (!team.paused) return null;
  const plan = team.paused === 'plan';
  return (
    <div className="team-paused" role="status" data-testid="team-paused">
      <span>
        {team.paused === 'plan'
          ? leadBusy
            ? 'The lead is still preparing the plan.'
            : planWords(team.tasks)
          : PAUSED[team.paused]}
      </span>
      <button
        type="button"
        className="small"
        onClick={onGoOn}
        disabled={plan && (leadBusy || !team.tasks.some(isOpenTask))}
        data-testid="team-go-on"
      >
        <Icon name="play" size={13} />
        {plan ? 'Start building' : 'Go on'}
      </button>
    </div>
  );
}

function TaskList({
  team,
  chats,
  onOpenChat,
  onError,
}: {
  team: Team;
  chats: ChatsById;
  onOpenChat(id: number): void;
  onError(message: string): void;
}) {
  const nameOf = useNames(team, chats);
  const r = useRedactor();
  const { proofs } = useGameProofs(team.projectId);
  /** The one I opened, to read what it asks for and what came back. */
  const [open, setOpen] = useState<number | null>(null);
  return (
    <ul className="team-tasks" data-testid="team-tasks">
      {inOrder(team.tasks).map((t) => {
        const who = nameOf(t.chatId);
        const proof = proofOfTask(proofs, team, t.n);
        const toggle = () => setOpen(open === t.n ? null : t.n);
        return (
          <li key={t.n} className={`team-task is-${t.state}`} data-testid={`team-task-${t.n}`}>
            <div className={`team-task-row ${proof ? 'has-evidence' : ''}`}>
              <button
                type="button"
                className="team-task-main"
                aria-expanded={open === t.n}
                onClick={toggle}
                title={`${r.text(t.title)}. ${open === t.n ? 'Close it' : 'Read the task'}`}
              >
                <span className="team-task-n">{t.n}</span>
                <span className="team-task-title">{r.text(t.title)}</span>
              </button>
              {proof && (
                <button
                  type="button"
                  className={`ghost small team-task-evidence is-${proof.verdict}`}
                  aria-expanded={open === t.n}
                  onClick={toggle}
                  data-testid={`team-task-evidence-${t.n}`}
                >
                  {evidenceWords(proof)}
                </button>
              )}
              <span className="team-task-state">{taskWords(t)}</span>
              {who && t.chatId !== null ? (
                <button
                  type="button"
                  className="ghost small team-task-who"
                  onClick={() => onOpenChat(t.chatId!)}
                  title={`Open ${who}`}
                >
                  {who}
                </button>
              ) : (
                <span className="team-task-who muted">{t.state === 'waiting' ? 'Whoever is free' : ''}</span>
              )}
            </div>
            {open === t.n && (
              <div className="team-task-more" data-testid={`team-task-more-${t.n}`}>
                <p>{r.text(t.brief)}</p>
                {t.files.length > 0 && (
                  <p className="muted">
                    Files: <span className="team-files">{r.text(t.files.join(', '))}</span>
                  </p>
                )}
                {t.note && (
                  <p>
                    <strong>Sent back:</strong> {r.text(t.note)}
                  </p>
                )}
                {t.report && (
                  <p>
                    <strong>Report:</strong> {r.text(t.report)}
                  </p>
                )}
                {proof && <ProofEvidence v={proof} onError={onError} />}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Over the message box: how the lead's team is getting on, or what this builder is on. */
export function TeamStrip({
  busy,
  chatId,
  chats,
  onOpenChat,
  onError,
}: {
  chatId: number;
  busy: boolean;
  chats: ChatsById;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}) {
  const team = teamOf(useTeams(), chatId);
  const nameOf = useNames(team, chats);
  const r = useRedactor();
  const [openPicked, setOpen] = useState<boolean | null>(null);
  if (!team) return null;
  // A plan that waits for my yes is there to be read.
  const open = openPicked ?? (team.paused === 'plan' && team.tasks.length > 0);
  const setPaused = (paused: boolean) =>
    void unwrap(
      api.teams.setPaused({
        id: team.id,
        paused,
        ...(!paused && team.paused === 'plan' ? { startPlan: true as const } : {}),
      }),
    )
      .then(loadTeams)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));

  if (team.leadChatId !== chatId) {
    const mine = team.tasks.find((t) => t.chatId === chatId && t.state === 'doing');
    return (
      <div className="team-strip" data-testid="team-strip">
        <div className="team-strip-head">
          <Icon name="users" size={15} />
          <span className="team-strip-text">
            {mine ? (
              <>
                <strong>Task {mine.n}</strong> {r.text(mine.title)}
              </>
            ) : team.leadChatId === null ? (
              'The team has no lead. Pick one on the Crew page.'
            ) : (
              'On a team. The lead hands it the next task.'
            )}
          </span>
          {team.leadChatId !== null && (
            <button
              type="button"
              className="ghost small"
              onClick={() => onOpenChat(team.leadChatId!)}
              data-testid="team-open-lead"
            >
              Open the lead
            </button>
          )}
        </div>
      </div>
    );
  }

  const count = teamTally(team.tasks);
  const n = team.builders.length;
  return (
    <div className="team-strip" data-testid="team-strip">
      <BuilderRequests key={team.id} team={team} onOpenChat={onOpenChat} onError={onError} />
      <div className="team-strip-head">
        <Icon name="users" size={15} />
        <span className="team-strip-text">
          <strong>
            Leads {n} {n === 1 ? 'builder' : 'builders'}
          </strong>{' '}
          {count || 'Nothing on the work list yet'}
        </span>
        {!team.paused && count && (
          <button
            type="button"
            className="ghost small"
            onClick={() => setPaused(true)}
            title="Hand out nothing more for now. What is being built still finishes."
            data-testid="team-pause"
          >
            <Icon name="pause" size={13} />
            Pause
          </button>
        )}
        <button
          type="button"
          className="ghost small"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          data-testid="team-toggle"
        >
          {open ? 'Hide' : 'Show'}
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
        </button>
      </div>
      <PausedLine team={team} leadBusy={busy} onGoOn={() => setPaused(false)} />
      {open && (
        <div className="team-strip-body">
          <ul className="team-crew-line">
            {team.builders.map((b) => {
              const t = team.tasks.find((x) => x.chatId === b && x.state === 'doing');
              const c = chats.get(b);
              return (
                <li key={b}>
                  <button type="button" className="ghost small" onClick={() => onOpenChat(b)} title="Open this chat">
                    {c && <ChatMark chat={c} size={13} />}
                    {nameOf(b)}
                    {t && <span className="muted">on {t.n}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {team.tasks.length > 0 && <TaskList team={team} chats={chats} onOpenChat={onOpenChat} onError={onError} />}
        </div>
      )}
    </div>
  );
}

/** One team on the Crew page: who is on it, what it is on, and what I can change about it. */
export function TeamBoard({
  team,
  chats,
  claudeAccounts,
  onOpenChat,
  onChanged,
}: {
  team: Team;
  /** The project's chats: names, and who could join. */
  chats: readonly Chat[];
  claudeAccounts: TrioAccount[];
  onOpenChat(chatId: number): void;
  /** Chats were made, filed or renamed: read them again. */
  onChanged?(): void;
}) {
  const teams = useTeams();
  const { choices, connected } = useModelChoices(claudeAccounts);
  const byId: ChatsById = new Map(chats.map((c) => [c.id, c]));
  const nameOf = useNames(team, byId);
  const modelName = useModelName();
  const [adding, setAdding] = useState(false);
  const [seat, setSeat] = useState<SeatKey>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (call: Promise<Result<unknown>>) => {
    setBusy(true);
    setError(null);
    try {
      await unwrap(call);
      loadTeams();
      onChanged?.();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const free = chats.filter(
    (c) => canJoin(c.provider) && c.helperOf === null && !c.worktreePath && !teamOf(teams, c.id),
  );
  const add = async () => {
    const s = toSeat(seat, new Map(choices.map((c) => [c.key, c.spec])));
    if (s && (await act(api.teams.addBuilder({ id: team.id, seat: s })))) {
      setAdding(false);
      setSeat('');
    }
  };
  const end = async () => {
    const ok = await confirmDialog({
      title: 'End this team?',
      body: 'Its chats stay, with everything they built. The work list closes, and nobody hands out work any more.',
      confirm: 'End team',
      danger: true,
    });
    if (ok) await act(api.teams.end({ id: team.id }));
  };
  const makeLead = (chatId: number) => act(api.teams.setLead({ id: team.id, chatId }));
  const items: MenuItem[] = [
    {
      id: 'end',
      label: 'End team (keeps its chats)',
      icon: 'x',
      danger: true,
      testId: 'team-end',
      run: () => void end(),
    },
  ];
  const lead = team.leadChatId === null ? null : byId.get(team.leadChatId);
  const count = teamTally(team.tasks);
  return (
    <section className="team-board" aria-label="Team" data-testid={`team-board-${team.id}`}>
      <header className="team-board-head">
        <h2>Team</h2>
        <span className="team-board-count">{count || 'Nothing on the work list yet'}</span>
        <button
          type="button"
          className="secondary small"
          disabled={busy || adding || team.builders.length >= MAX_BUILDERS}
          onClick={() => setAdding(true)}
          data-testid="team-board-add"
        >
          <Icon name="plus" size={13} />
          Add a builder
        </button>
        {!team.paused && (
          <button
            type="button"
            className="secondary small"
            disabled={busy}
            onClick={() => void act(api.teams.setPaused({ id: team.id, paused: true }))}
            title="Hand out nothing more for now. What is being built still finishes."
            data-testid="team-board-pause"
          >
            <Icon name="pause" size={13} />
            Pause
          </button>
        )}
        <Menu label="More for this team" testId="team-board-menu" items={items} />
      </header>
      <PausedLine
        team={team}
        onGoOn={() =>
          void act(
            api.teams.setPaused({
              id: team.id,
              paused: false,
              ...(team.paused === 'plan' ? { startPlan: true as const } : {}),
            }),
          )
        }
      />
      {error && (
        <p className="crew-role-error" role="alert" data-testid="team-error">
          {error}
        </p>
      )}
      {adding && (
        <div className="team-adding">
          <SeatSelect
            label="Who builds"
            value={seat}
            onPick={setSeat}
            choices={choices}
            connected={connected}
            chats={free}
            testId="team-add-seat"
          />
          <button
            type="button"
            className="small"
            disabled={!seat || busy}
            onClick={() => void add()}
            data-testid="team-add-ok"
          >
            Add
          </button>
          <button type="button" className="ghost small" onClick={() => setAdding(false)}>
            Cancel
          </button>
        </div>
      )}
      <ul className="team-people">
        <li className="team-person is-lead" data-testid="team-lead-row">
          {lead ? (
            <>
              <ChatMark chat={lead} />
              <button type="button" className="team-person-name" onClick={() => onOpenChat(lead.id)}>
                {nameOf(lead.id)}
              </button>
              <span className="muted">{modelName(lead)}, hands out the work and checks it</span>
            </>
          ) : (
            <span className="team-no-lead">
              No lead: its chat was archived. Nothing goes out until a builder below leads.
            </span>
          )}
        </li>
        {team.builders.map((b) => {
          const c = byId.get(b);
          const t = team.tasks.find((x) => x.chatId === b && x.state === 'doing');
          const who = nameOf(b)!;
          return (
            <li key={b} className="team-person" data-testid={`team-builder-row-${b}`}>
              {c && <ChatMark chat={c} />}
              <button type="button" className="team-person-name" onClick={() => onOpenChat(b)}>
                {who}
              </button>
              <span className="muted">
                {c ? `${modelName(c)}, ` : ''}
                {t ? `on task ${t.n}` : c?.pausedAt ? 'paused' : 'no task right now'}
              </span>
              <Menu
                label={`More for ${who}`}
                testId={`team-builder-menu-${b}`}
                items={[
                  {
                    id: 'lead',
                    label: 'Make it the lead',
                    icon: 'star',
                    disabled: !c || !canJoin(c.provider),
                    testId: `team-make-lead-${b}`,
                    run: () => void makeLead(b),
                  },
                  {
                    id: 'off',
                    label: 'Take it off the team',
                    hint: t ? 'finishes its task first' : 'keeps the chat',
                    icon: 'x',
                    testId: `team-take-off-${b}`,
                    run: () => void act(api.teams.removeBuilder({ id: team.id, chatId: b })),
                  },
                ]}
              />
            </li>
          );
        })}
      </ul>
      {team.tasks.length > 0 && <TaskList team={team} chats={byId} onOpenChat={onOpenChat} onError={setError} />}
      {team.stopAt !== null && (
        <p className="muted team-stop-at">Stops and asks you when a weekly plan it uses reaches {team.stopAt}%.</p>
      )}
      <label className="team-ideas">
        <span>
          <strong>The lead may ask other AIs for ideas</strong>
          <small className="muted">
            In short huddles that end by themselves, up to 5 a day. Off: it asks you first.
          </small>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={team.ideas}
          disabled={busy}
          onChange={(e) => void act(api.teams.setIdeas({ id: team.id, ideas: e.target.checked }))}
          data-testid="team-board-ideas"
        />
      </label>
    </section>
  );
}

function BuilderRequests({
  team,
  onOpenChat,
  onError,
}: {
  team: Team;
  onOpenChat(id: number): void;
  onError(message: string): void;
}) {
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [revision, refresh] = useState(0);
  const modelName = useModelName();
  const r = useRedactor();
  const ids = team.builders.join(',');
  useEffect(() => {
    const members = new Set(ids.split(',').map(Number));
    let serial = 0;
    const load = () => {
      const version = ++serial;
      void unwrap(api.deliverables.pendingCards())
        .then((rows) => {
          if (version === serial) setCards(rows.filter((row) => members.has(row.chatId)));
        })
        .catch((e: unknown) => {
          if (version === serial) onError(e instanceof Error ? e.message : String(e));
        });
    };
    const off = api.chats.onEvent(({ chatId, event }) => {
      if (
        members.has(chatId) &&
        (event.kind === 'permission' || event.kind === 'permission-resolved' || event.kind === 'busy')
      )
        load();
    });
    load();
    return () => {
      serial++;
      off();
    };
  }, [ids, revision, onError]);
  const pending = cards
    .filter((c) => team.builders.includes(c.chatId) && c.projectId === team.projectId)
    .flatMap((c) => c.pending.map((request) => ({ c, request })));
  if (!pending.length) return null;
  return (
    <div className="team-requests" data-testid="team-requests">
      <strong role="status">
        {pending.length === 1
          ? '1 builder request needs your approval'
          : pending.length + ' builder requests need your approval'}
      </strong>
      {pending.map(({ c, request }) => (
        <div key={c.chatId + ':' + request.requestId}>
          <button className="ghost small" type="button" onClick={() => onOpenChat(c.chatId)}>
            Open {r.name(c.chatTitle)} (chat {c.chatId})
          </button>
          <PermissionCard
            request={request}
            providerName={modelName(c)}
            cwd={c.cwd}
            onAnswer={(answer) => {
              void unwrap(api.chats.answerPermission({ chatId: c.chatId, requestId: request.requestId, ...answer }))
                .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
                .finally(() => refresh((n) => n + 1));
            }}
          />
        </div>
      ))}
    </div>
  );
}
