// A team at work: what needs me on top, then its parts, who is on it, and every chat of the project with its role.
// It opens for a project; a project can have several teams, and one that has none still has its chats here.
import { useState, type ReactNode } from 'react';
import type { TrioAccount } from '../../../electron/chat/trio';
import type { Chat, Project, ProjectFolder, Result, Team } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { ProofEvidence, useGameProofs } from '../../components/GameProofs';
import { PermissionCard } from '../../components/PermissionCard';
import { useCardGuard } from '../../components/useCardGuard';
import type { ChatActivity } from '../../components/Sidebar';
import { plainPermissionCopy } from '../../components/chat20/aiPermissions';
import { evidenceWords, proofOfTask } from '../../components/proofMatch';
import { useProfilesStore } from '../../public-ui/profilesStore';
import { useRedactor } from '../../recording';
import { PAUSED, inOrder, isOpenTask, loadTeams, planWords, useTeams } from '../../teams';
import {
  Button,
  Card,
  EmptyState,
  Fold,
  Icon,
  Menu,
  Notice,
  Page,
  Row,
  StateMark,
  Tag,
  confirmDialog,
  type MenuItem,
  type WorkState,
} from '../../ui';
import { ProjectChats } from './ProjectChats';
import { quietWords } from '../../../electron/shared/activity-words';
import { QuietFor } from '../../components/Quiet';
import { TeamMembers } from './TeamMembers';
import { aiName, shownAi } from './names';
import { listed } from './talk-words';
import { useLeadState, useTeamAsks, type ChatsById } from './team-data';
import './team.css';
import './work.css';
import { partWords, partsOf, workSub } from './work-words';

const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

const MARK: Record<string, { state: WorkState; words: string }> = {
  doing: { state: 'working', words: 'Working' },
  check: { state: 'working', words: 'Being checked' },
  stuck: { state: 'failed', words: 'Stuck' },
  waiting: { state: 'waiting', words: 'Waiting' },
  done: { state: 'finished', words: 'Done' },
};

export interface TeamWorkPageProps {
  project: Project;
  /** The team to show first; null for the newest of the project. */
  teamId: number | null;
  chats: readonly Chat[];
  folders: readonly ProjectFolder[];
  activity: Readonly<Record<number, ChatActivity>>;
  claudeAccounts: TrioAccount[];
  /** The chat that leads the project, picked here or by its team or workspace. */
  lead: Chat | null;
  onSetLead?(chatId: number | null): void;
  onOpenChat(chatId: number): void;
  onTell?(): void;
  onSplit?(): void;
  /** The Workspace map; not on the phone. */
  onSeeMap?(): void;
  /** Chats were made, filed, renamed or got a role: read them again. */
  onChanged(): void;
  /** Where I came from: what the way back says. */
  from?: 'team' | 'project';
  onBack?(): void;
}

/** The same work, drawn as a map of every project and its chats. */
const SeeMap = ({ onClick }: { onClick(): void }) => (
  <Button kind="quiet" icon="city" onClick={onClick} testId="see-as-map">
    See it as a map
  </Button>
);

export function TeamWorkPage(props: TeamWorkPageProps) {
  const { project, teamId, onSplit, onTell, onSeeMap, onBack, from = 'team' } = props;
  const rec = useRedactor();
  const teams = useTeams().filter((t) => t.projectId === project.id);
  const [picked, setPicked] = useState<number | null>(null);
  const team = teams.find((t) => t.id === (picked ?? teamId)) ?? teams.at(-1) ?? null;
  const back = onBack ? { back: { label: from === 'team' ? 'Team up' : rec.name(project.name), onClick: onBack } } : {};
  const others = teams.filter((t) => t !== team);
  const nameOf = (t: Team) => rec.name(props.folders.find((f) => f.id === t.folderId)?.name ?? project.name);
  if (team)
    return (
      <TeamAtWork key={team.id} {...props} team={team} title={nameOf(team)}>
        {others.length > 0 && (
          <section aria-labelledby="work-others">
            <h2 className="tu-h" id="work-others">
              Other teams here
            </h2>
            <div className="work-others">
              {others.map((t) => (
                <Button key={t.id} icon="users" onClick={() => setPicked(t.id)} testId={`team-other-${t.id}`}>
                  {nameOf(t)}
                </Button>
              ))}
            </div>
          </section>
        )}
      </TeamAtWork>
    );
  return (
    <Page
      wide
      title={rec.name(project.name)}
      subtitle="Nobody splits the work here right now. These are its chats, and what each of them is for."
      testId="crew-pane"
      actions={
        <div className="tu-buttons">
          {onSeeMap && <SeeMap onClick={onSeeMap} />}
          {onTell && (
            <Button icon="send" onClick={onTell} testId="crew-broadcast">
              Tell several chats
            </Button>
          )}
        </div>
      }
      {...back}
    >
      <Card>
        <EmptyState
          icon="branch"
          title="No team yet"
          body="One AI plans and hands out the parts, the others build and test them."
          action={
            onSplit && (
              <Button kind="main" onClick={onSplit} testId="crew-new-team">
                Split the work
              </Button>
            )
          }
        />
      </Card>
      <section aria-labelledby="work-chats">
        <h2 className="tu-h" id="work-chats">
          Every chat of this project
        </h2>
        <ProjectChats {...props} />
      </section>
    </Page>
  );
}

function TeamAtWork({
  project,
  team,
  title,
  chats,
  activity,
  claudeAccounts,
  lead: projectLead,
  onSetLead,
  onOpenChat,
  onTell,
  onSplit,
  onSeeMap,
  onChanged,
  from = 'team',
  onBack,
  children,
}: TeamWorkPageProps & { team: Team; title: string; children?: ReactNode }) {
  const rec = useRedactor();
  const { profileById } = useProfilesStore();
  const { proofs } = useGameProofs(team.projectId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const leadDoes = useLeadState(team);
  const members = team.leadChatId === null ? team.builders : [team.leadChatId, ...team.builders];
  const { pending, again } = useTeamAsks(team.projectId, members, setError);
  const settling = useCardGuard(pending.map(({ request }) => request.requestId));
  const byId: ChatsById = new Map(chats.map((c) => [c.id, c]));

  const aiOf = (id: number) => {
    const c = byId.get(id);
    return c ? shownAi(rec, aiName(c, profileById)) : `Chat ${id}`;
  };
  /** By its AI, as long as only one on the team runs on that; else with its job or its title. */
  const whoIs = (id: number | null): string | null => {
    if (id === null) return null;
    const ai = aiOf(id);
    if (members.filter((m) => aiOf(m) === ai).length < 2) return ai;
    if (id === team.leadChatId) return `The lead (${ai})`;
    const c = byId.get(id);
    const job = team.jobs[id]?.name || c?.teamRoleName?.trim() || (c ? rec.name(c.title) : '');
    return job ? `${job} (${ai})` : ai;
  };
  const leadName = whoIs(team.leadChatId);

  const act = async (call: Promise<Result<unknown>>) => {
    setBusy(true);
    setError(null);
    try {
      await unwrap(call);
      loadTeams();
      onChanged();
      return true;
    } catch (e) {
      setError(say(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const plan = team.paused === 'plan';
  const planReady = plan && team.tasks.some(isOpenTask) && leadDoes !== 'writing';
  const planStuck = plan && !planReady && leadDoes !== 'writing';
  /** It stands still until I say something; a pause of my own is no news to me. */
  const waits = team.paused !== null && !plan && team.paused !== 'me';
  const noLead = team.leadChatId === null;
  const needs = pending.length + Number(planReady || planStuck) + Number(waits) + Number(noLead);
  const { done, all } = partsOf(team.tasks);
  const parts = inOrder(team.tasks);
  const goOn = () =>
    void act(api.teams.setPaused({ id: team.id, paused: false, ...(plan ? { startPlan: true as const } : {}) }));
  const toggle = (key: string) => setOpen(open === key ? null : key);
  const you = <Tag tone="warn">You</Tag>;

  const items: MenuItem[] = [
    ...(team.paused
      ? []
      : [
          {
            id: 'pause',
            label: 'Pause the team',
            detail: 'What is being built still finishes',
            icon: 'pause' as const,
            testId: 'team-board-pause',
            run: () => void act(api.teams.setPaused({ id: team.id, paused: true })),
          },
        ]),
    ...(onTell
      ? [{ id: 'tell', label: 'Tell several chats', icon: 'send' as const, testId: 'crew-broadcast', run: onTell }]
      : []),
    ...(onSplit
      ? [{ id: 'new', label: 'Start another team', icon: 'branch' as const, testId: 'crew-new-team', run: onSplit }]
      : []),
    {
      id: 'end',
      label: 'End this team',
      detail: 'Its chats stay',
      icon: 'x',
      danger: true,
      separatorBefore: true,
      testId: 'team-end',
      run: () =>
        void confirmDialog({
          title: 'End this team?',
          body: 'Its chats stay, with everything they built. The list of parts closes, and nobody hands out work any more.',
          confirm: 'End the team',
          danger: true,
        }).then((ok) => ok && act(api.teams.end({ id: team.id }))),
    },
  ];

  return (
    <Page
      wide
      title={title}
      subtitle={workSub(rec.name(project.name), team.tasks, needs)}
      testId="crew-pane"
      actions={
        <div className="tu-buttons">
          {onSeeMap && <SeeMap onClick={onSeeMap} />}
          <Menu label="More for this team" items={items} className="tu-more" testId="team-board-menu">
            <Icon name="more" size={17} />
          </Menu>
          {team.leadChatId !== null && (
            <Button
              kind="main"
              size="lg"
              icon="opinion"
              onClick={() => onOpenChat(team.leadChatId!)}
              testId="team-message-lead"
            >
              Message the lead
            </Button>
          )}
        </div>
      }
      {...(onBack ? { back: { label: from === 'team' ? 'Team up' : rec.name(project.name), onClick: onBack } } : {})}
    >
      {all > 0 && (
        <progress
          className="work-bar"
          value={done}
          max={all}
          aria-label="Parts done"
          aria-valuetext={`${done} of ${all}`}
          data-testid="team-progress"
        />
      )}
      {error && <Notice tone="danger" message={error} onDismiss={() => setError(null)} testId="team-error" />}

      <Card testId={`team-board-${team.id}`}>
        {needs > 0 && (
          <ul className="work-list" aria-label="Needs you" data-testid="team-needs">
            {pending.map(({ c, request }) => {
              const key = `ask:${c.chatId}:${request.requestId}`;
              const who = whoIs(c.chatId) ?? aiName(c, profileById);
              const part = team.tasks.find((t) => t.chatId === c.chatId && t.state === 'doing');
              const asks = plainPermissionCopy(request, who, '', null, {
                cwd: c.cwd,
                provider: c.provider,
                ...(rec.on ? { maskPath: (p: string) => rec.path(p) } : {}),
              }).title;
              return (
                <li key={key}>
                  <Row
                    leading={you}
                    title={part ? rec.text(part.title) : `${who} has a question`}
                    subtitle={asks}
                    trailing={
                      <Button
                        kind={open === key ? 'plain' : 'main'}
                        size="sm"
                        aria-expanded={open === key}
                        aria-label={`${open === key ? 'Close' : 'Answer'}: ${asks}`}
                        onClick={() => toggle(key)}
                        testId={`team-answer-${c.chatId}`}
                      >
                        {open === key ? 'Close' : 'Answer'}
                      </Button>
                    }
                  />
                  {open === key && (
                    <fieldset className="card-guard" disabled={settling}>
                      <div className="work-more">
                        <PermissionCard
                          request={request}
                          providerName={who}
                          provider={c.provider}
                          cwd={c.cwd}
                          onAnswer={(answer) =>
                            unwrap(
                              api.chats.answerPermission({
                                chatId: c.chatId,
                                requestId: request.requestId,
                                ...answer,
                              }),
                            )
                              .catch((e: unknown) => setError(say(e)))
                              .finally(again)
                          }
                        />
                        <Button size="sm" onClick={() => onOpenChat(c.chatId)}>
                          Open its chat
                        </Button>
                      </div>
                    </fieldset>
                  )}
                </li>
              );
            })}
            {(planReady || planStuck || waits) && (
              <li data-testid="team-paused">
                <Row
                  leading={you}
                  title={
                    planReady ? 'Read the plan' : planStuck ? 'There is no plan yet' : 'The team waits for your word'
                  }
                  subtitle={
                    team.paused && team.paused !== 'plan' ? PAUSED[team.paused] : planWords(team.tasks, leadDoes)
                  }
                  trailing={
                    planStuck ? (
                      !noLead && (
                        <Button kind="main" size="sm" onClick={() => onOpenChat(team.leadChatId!)}>
                          Open its chat
                        </Button>
                      )
                    ) : (
                      <Button kind="main" size="sm" icon="play" disabled={busy} onClick={goOn} testId="team-go-on">
                        {planReady ? 'Start building' : 'Go on'}
                      </Button>
                    )
                  }
                />
              </li>
            )}
            {noLead && (
              <li data-testid="team-no-lead">
                <Row
                  leading={you}
                  title="Nobody leads this team"
                  subtitle="Its lead's chat was archived. Nothing goes out until another one leads: pick it under Who is on it"
                />
              </li>
            )}
          </ul>
        )}
        {team.paused === 'me' && (
          <div className={needs ? 'work-seam' : ''} data-testid="team-paused">
            <Row
              leading={<StateMark state="waiting" label="Paused" />}
              title="You paused the team"
              subtitle="What is being built now still finishes"
              trailing={
                <Button size="sm" icon="play" disabled={busy} onClick={goOn} testId="team-go-on">
                  Go on
                </Button>
              }
            />
          </div>
        )}
        {parts.length > 0 ? (
          <ul
            className={`work-list${needs || team.paused === 'me' ? ' work-seam' : ''}`}
            aria-label="Parts"
            data-testid="team-tasks"
          >
            {parts.map((t) => {
              const key = `part:${t.n}`;
              const proof = proofOfTask(proofs, team, t.n);
              const since = t.state === 'doing' && t.chatId !== null ? activity[t.chatId]?.quiet : undefined;
              const mark = since ? { state: 'silent' as const, words: quietWords(since) } : MARK[t.state]!;
              return (
                <li key={t.n} data-testid={`team-task-${t.n}`} data-state={t.state}>
                  <Row
                    leading={
                      <StateMark
                        state={mark.state}
                        label={mark.words}
                        glyphOnly={t.state !== 'stuck'}
                        className={t.state === 'waiting' ? 'work-queued' : undefined}
                      />
                    }
                    title={rec.text(t.title)}
                    subtitle={
                      since ? (
                        <>
                          {rec.text(whoIs(t.chatId) ?? 'Its chat')}: <QuietFor since={since} />
                        </>
                      ) : (
                        rec.text(partWords(t, whoIs(t.chatId), leadName))
                      )
                    }
                    trailing={
                      <span className="work-side">
                        {proof && <Tag testId={`team-task-evidence-${t.n}`}>{evidenceWords(proof)}</Tag>}
                        {(t.state === 'stuck' || since) && t.chatId !== null && (
                          <Button size="sm" onClick={() => onOpenChat(t.chatId!)} testId={`team-stuck-open-${t.n}`}>
                            Open its chat
                          </Button>
                        )}
                        <Button
                          kind="quiet"
                          size="sm"
                          icon={open === key ? 'chevronDown' : 'chevronRight'}
                          aria-expanded={open === key}
                          aria-label={`${open === key ? 'Close' : 'Read'} part ${t.n}: ${rec.text(t.title)}`}
                          onClick={() => toggle(key)}
                          testId={`team-task-open-${t.n}`}
                        />
                      </span>
                    }
                  />
                  {open === key && (
                    <div className="work-more" data-testid={`team-task-more-${t.n}`}>
                      <p>{rec.text(t.brief)}</p>
                      {t.files.length > 0 && (
                        <p>
                          <strong>Files:</strong>{' '}
                          <span className="work-files">{t.files.map((f) => rec.path(f)).join(', ')}</span>
                        </p>
                      )}
                      {t.note && (
                        <p>
                          <strong>Sent back:</strong> {rec.text(t.note)}
                        </p>
                      )}
                      {t.report && (
                        <p>
                          <strong>What it says:</strong> {rec.text(t.report)}
                        </p>
                      )}
                      {proof && <ProofEvidence v={proof} onError={setError} />}
                      {t.chatId !== null && t.state !== 'stuck' && (
                        <Button size="sm" onClick={() => onOpenChat(t.chatId!)}>
                          Open its chat
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          needs === 0 &&
          team.paused !== 'me' && (
            <Row
              leading={<StateMark state={plan ? 'working' : 'waiting'} glyphOnly />}
              title="No parts yet"
              subtitle={
                plan ? planWords(team.tasks, leadDoes) : 'The lead writes them down once you tell it what the job is'
              }
            />
          )
        )}
      </Card>

      <div className="work-folds">
        <Fold
          summary={`Who is on it: ${listed(members.map((m) => whoIs(m) ?? ''))}`}
          defaultOpen={noLead}
          testId="team-who"
        >
          <TeamMembers
            team={team}
            chats={chats}
            claudeAccounts={claudeAccounts}
            activity={activity}
            busy={busy}
            whoIs={whoIs}
            act={act}
            onOpenChat={onOpenChat}
          />
        </Fold>
        <Fold summary={`Every chat of this project (${chats.length})`} testId="crew-who">
          <ProjectChats
            project={project}
            chats={chats}
            activity={activity}
            lead={projectLead}
            {...(onSetLead ? { onSetLead } : {})}
            onOpenChat={onOpenChat}
            onChanged={onChanged}
          />
        </Fold>
      </div>
      {children}
    </Page>
  );
}
