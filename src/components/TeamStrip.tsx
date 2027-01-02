// A team at work (electron/chat/teams.ts), as a strip over the message box of its chats. Its page is
// src/pages/team/TeamWorkPage.tsx.
import { useState } from 'react';
import type { Team } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useNames, useTeamAsks, type ChatsById } from '../pages/team/team-data';
import { QuietFor } from './Quiet';
import { useRedactor } from '../recording';
import {
  PAUSED,
  inOrder,
  isOpenTask,
  loadTeams,
  planWords,
  taskWords,
  teamOf,
  teamTally,
  useTeams,
  type LeadState,
} from '../teams';
import { ChatMark, useModelName } from './ChatMark';
import { ProofEvidence, useGameProofs } from './GameProofs';
import { Icon } from './Icon';
import { CardGuard } from './CardGuard';
import { PermissionCard } from './PermissionCard';
import { evidenceWords, proofOfTask } from './proofMatch';
import './team.css';

function PausedLine({ team, lead, onGoOn }: { team: Team; lead: LeadState; onGoOn(): void }) {
  if (!team.paused) return null;
  const plan = team.paused === 'plan';
  const leadBusy = lead === 'writing';
  return (
    <div className="team-paused" role="status" data-testid="team-paused">
      <span>
        {team.paused === 'plan'
          ? leadBusy && team.tasks.some(isOpenTask)
            ? 'The lead is still preparing the plan.'
            : planWords(team.tasks, lead)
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
  silent,
  onOpenChat,
  onError,
}: {
  team: Team;
  chats: ChatsById;
  silent: ReadonlyMap<number, number> | undefined;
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
              <span className="team-task-state">
                {t.state === 'doing' && silent?.has(t.chatId ?? 0) ? (
                  <QuietFor since={silent.get(t.chatId!)!} />
                ) : (
                  taskWords(t)
                )}
              </span>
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
  lead,
  chatId,
  chats,
  silent,
  onOpenChat,
  onError,
}: {
  chatId: number;
  /** What the chat it stands in is doing, when that one leads. */
  lead: LeadState;
  chats: ChatsById;
  /** Chats that give no sign of life any more, since when. */
  silent?: ReadonlyMap<number, number>;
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
              "The team has no lead. Pick one on the team's page."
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
      <PausedLine team={team} lead={lead} onGoOn={() => setPaused(false)} />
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
          {team.tasks.length > 0 && (
            <TaskList team={team} chats={chats} silent={silent} onOpenChat={onOpenChat} onError={onError} />
          )}
        </div>
      )}
    </div>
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
  const modelName = useModelName();
  const r = useRedactor();
  const { pending, again } = useTeamAsks(team.projectId, team.builders, onError);
  if (!pending.length) return null;
  return (
    <div className="team-requests" data-testid="team-requests">
      <strong role="status">
        {pending.length === 1
          ? '1 builder request needs your approval'
          : pending.length + ' builder requests need your approval'}
      </strong>
      <CardGuard keys={pending.map(({ request }) => request.requestId)} label="What the builders ask">
        {pending.map(({ c, request }) => (
          <div key={c.chatId + ':' + request.requestId}>
            <button className="ghost small" type="button" onClick={() => onOpenChat(c.chatId)}>
              Open {r.name(c.chatTitle)} (chat {c.chatId})
            </button>
            <PermissionCard
              request={request}
              providerName={modelName(c)}
              cwd={c.cwd}
              onAnswer={(answer) =>
                unwrap(api.chats.answerPermission({ chatId: c.chatId, requestId: request.requestId, ...answer }))
                  .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
                  .finally(again)
              }
            />
          </div>
        ))}
      </CardGuard>
    </div>
  );
}
