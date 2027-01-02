// One project: two things to do now, its chats, then everything else it has.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Chat, HuddleSummary, Project } from '../../electron/shared/types';
import type { ProjectProfileId } from '../../electron/shared/project-profiles';
import type { GameStatus } from '../../electron/shared/game';
import { api, unwrap } from '../api';
import { agentLabel } from '../agentLabel';
import { openBeside } from '../chat-side';
import { ChatMark } from '../components/ChatMark';
import { checksWords } from '../components/ChecksPane';
import { UndoDialog } from '../components/changes/UndoDialog';
import { huddlesOf, openTalk } from '../components/project-waiting';
import { workspaceTitles } from '../gameStudio/model';
import type { StudioStatus } from '../gameStudio/types';
import { useProfilesStore } from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import {
  Button,
  Card,
  confirmDialog,
  Dialog,
  Fold,
  Notice,
  Page,
  Row,
  Section,
  StateMark,
  Tag,
  type NoticeTone,
} from '../ui';
import { activityWords } from '../words';
import { ChecksDialog } from './project/ChecksDialog';
import { SetUpDialog, type SetUpDone } from './project/SetUpDialog';
import { type ProjectPoint, useProjectData } from './project/project-data';
import {
  ago,
  aiName,
  count,
  folderWords,
  lastUsed,
  mediaWords,
  ownChecksWords,
  phoneOf,
  phoneWords,
  say,
  shipsAs,
} from './project/words';
import { shipProgress } from './StoresPage';
import './ProjectPage.css';

/** Idle chats shown before the rest are asked for. The ones at work or waiting always show. */
const IDLE_SHOWN = 5;
/** What a newer set-up brings, at most this many lines: the review has all of it. */
const NEWS_SHOWN = 3;
/** What waits for me: this many in the card, the rest when asked. */
const WAITING_SHOWN = 3;
/** So many points to go back to are listed. */
const POINTS_LISTED = 12;

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** "2:05" for a turn that has run two minutes and five seconds. */
function elapsed(ms: number, now: number): string {
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

interface Waits {
  key: string;
  testId?: string;
  title: string;
  by: string;
  look(): void;
}

export interface ProjectPageProps {
  project: Project;
  profile: ProjectProfileId | null;
  chats: Chat[];
  folderNames: string[];
  activity: Record<number, { busy: boolean; waiting: number }>;
  /** The huddles whose rounds are over and that wait for me, in every project. */
  huddles: HuddleSummary[];
  /** Every talk of this session, over or not. */
  talks: HuddleSummary[];
  /** Who leads its chats, by the team, the set-up or my pick. */
  lead: Chat | null;
  /** The checks of a game project; null for any other. */
  game: GameStatus | null;
  studioStatus: StudioStatus | null;
  /** On this computer, not the phone's page: folders, checks and set-up are here. */
  here: boolean;
  /** Just added: its set-up is open at once. */
  setUpFirst: boolean;
  onSetUpSeen(): void;
  onBack(): void;
  onOpenChat(chatId: number): void;
  onOpenHuddle(huddle: HuddleSummary): void;
  onOpenStores(): void;
  onOpenChecks(): void;
  onOpenFiles(): void;
  onOpenNeeds(): void;
  onOpenSkills(): void;
  /** Who works on it together. */
  onOpenTeam(): void;
  /** Several AIs discuss something here: the talk that goes on, or a new one. */
  onTalk(): void;
  /** What its chats remember. */
  onOpenMemory(): void;
  /** The built-in development knowledge. */
  onOpenKnowledge(): void;
  onNewChat(): void;
  /** A new chat here with these words in its box, not sent. */
  onAsk(words: string): void;
  /** The New team window, for this project. */
  onNewTeam(): void;
  /** The full set-up window. */
  onOpenSetup(): void;
  onDismissUpgrade(): void;
  onRemove(): void;
  onError(message: string): void;
}

export function ProjectPage({
  project,
  profile,
  chats,
  folderNames,
  activity,
  huddles,
  talks,
  lead,
  game,
  studioStatus,
  here,
  setUpFirst,
  onSetUpSeen,
  onBack,
  onOpenChat,
  onOpenHuddle,
  onOpenStores,
  onOpenChecks,
  onOpenFiles,
  onOpenNeeds,
  onOpenSkills,
  onOpenTeam,
  onTalk,
  onOpenMemory,
  onOpenKnowledge,
  onNewChat,
  onAsk,
  onNewTeam,
  onOpenSetup,
  onDismissUpgrade,
  onRemove,
  onError,
}: ProjectPageProps) {
  const r = useRedactor();
  const { profileById } = useProfilesStore();
  const ships = shipsAs(profile, studioStatus?.workspaces);
  const data = useProjectData({
    project,
    chats,
    phone: ships === 'mobile',
    ownChecks: here && !game?.info,
    guides: here,
    setUp: studioStatus,
  });
  const { now, turns, changes, assets, diff, folder, deliverables, handoffs, points, skills, knowledge, runs } = data;
  /** The project whose idle chats all show: another one starts short again. */
  const [allIdleOf, setAllIdleOf] = useState<number | null>(null);
  const [allWaitingOf, setAllWaitingOf] = useState<number | null>(null);
  const [popup, setPopup] = useState<'setup' | 'checks' | 'points' | null>(setUpFirst ? 'setup' : null);
  useEffect(() => {
    if (setUpFirst) onSetUpSeen();
  }, [setUpFirst, onSetUpSeen]);
  /** Undo in one of its chats, open at this message. */
  const [undoAt, setUndoAt] = useState<{ chat: Chat; messageId: number } | null>(null);
  const [notice, setNotice] = useState<{ words: string; tone: NoticeTone; undo?: () => void } | null>(null);

  const names = useMemo(() => [project.name, ...folderNames], [project.name, folderNames]);
  const profileName = useCallback(
    (c: Chat) => (c.profileId ? profileById.get(c.profileId)?.name : null),
    [profileById],
  );
  const ai = (c: Chat) => aiName(c, profileName(c));
  /** What a chat is called: its role or title, then who answers when only the role says it. */
  const label = (c: Chat) => r.name(agentLabel(c, names, profileName(c)).role);

  const turnOf = new Map(turns.map((t) => [t.chatId, t]));
  const rank = (c: Chat) => (activity[c.id]?.waiting ? 0 : turnOf.has(c.id) || activity[c.id]?.busy ? 1 : 2);
  const sorted = [...chats].sort((a, b) => rank(a) - rank(b) || (lastUsed(b) ?? 0) - (lastUsed(a) ?? 0) || a.id - b.id);
  const atWork = sorted.filter((c) => rank(c) === 1).length;
  const idle = sorted.filter((c) => rank(c) === 2);
  // One more than fits is shown too: a button that brings a single row takes as much room as the row.
  const short = allIdleOf !== project.id && idle.length > IDLE_SHOWN + 1;
  const listed = short ? sorted.slice(0, sorted.length - idle.length + IDLE_SHOWN) : sorted;
  const byId = new Map(chats.map((c) => [c.id, c]));

  const waits: Waits[] = [
    ...chats
      .filter((c) => activity[c.id]?.waiting)
      .map((c) => ({
        key: `w${c.id}`,
        title: label(c),
        by: `${ai(c)} waits for your answer`,
        look: () => onOpenChat(c.id),
      })),
    ...huddlesOf(huddles, chats).map((h) => ({
      key: `t${h.id}`,
      testId: `ov-huddle-${h.id}`,
      title: r.text(h.topic),
      by: 'They talked it over and wait for you',
      look: () => onOpenHuddle(h),
    })),
    ...deliverables.map((d) => ({
      key: `d${d.id}`,
      title: r.text(d.title),
      by: `Handed in for review by ${r.name(d.chatTitle)}`,
      look: onOpenNeeds,
    })),
    ...handoffs.map((h) => ({
      key: `h${h.id}`,
      title: r.text(h.summary),
      by: `A handoff from ${r.name(h.chatTitle)}`,
      look: onOpenNeeds,
    })),
  ];
  const [firstWait, ...moreWaits] = waits;
  const waitsShown = allWaitingOf === project.id ? moreWaits : moreWaits.slice(0, WAITING_SHOWN - 1);

  const warning = folderWords(folder);
  const gone = folder?.state === 'gone';

  /** The chat whose Changes show what isn't saved yet: the last one that changed a file here, else the last used. */
  const changer =
    changes.map((e) => byId.get(e.chatId)).find((c) => c && !c.worktreePath) ??
    [...chats].sort((a, b) => (lastUsed(b) ?? 0) - (lastUsed(a) ?? 0)).find((c) => !c.worktreePath);
  const lookAtChanges = () => {
    openBeside(changer!.id, 'changes');
    onOpenChat(changer!.id);
  };

  const goBack = async (point: ProjectPoint) => {
    const { chat } = point;
    // From the saved copies: what it will change, and what it has to ask, comes first.
    if (point.messageId !== null) {
      setPopup(null);
      setUndoAt({ chat, messageId: point.messageId });
      return;
    }
    const ok = await confirmDialog({
      title: 'Put the files back from this copy?',
      body: `The copy "${label(chat)}" works in goes back to how it was ${ago(point.at)}. How it is now is saved first, so you can come forward again.`,
      confirm: 'Put the files back',
    });
    if (!ok) return;
    try {
      await unwrap(api.git.restorePoint({ chatId: chat.id, id: point.id }));
      data.wentBack();
      setPopup(null);
      setNotice({ words: `The files of "${label(chat)}" are as they were ${ago(point.at)}.`, tone: 'ok' });
    } catch (e) {
      onError(say(e));
    }
  };
  const setPaused = (chatId: number, paused: boolean) =>
    void unwrap(api.chats.setPaused({ chatId, paused })).catch((e: unknown) => onError(say(e)));

  const isSetUp = (studioStatus?.version ?? null) !== null;
  const upgrade = here && studioStatus?.state === 'upgrade';
  const news = studioStatus?.news ?? [];
  const setUpDone = ({ words, runId, team }: SetUpDone) => {
    setPopup(null);
    setNotice({
      words,
      tone: 'ok',
      ...(runId
        ? {
            undo: () =>
              void unwrap(api.gameStudio.rollback({ projectId: project.id, runId, dry: false }))
                .then(() => setNotice({ words: 'It is as it was before the set-up.', tone: 'info' }))
                .catch((e: unknown) => onError(say(e))),
          }
        : {}),
    });
    if (team) onNewTeam();
  };

  const ship = ships ? shipProgress(project.id, ships) : null;
  const gameWords = game?.info ? checksWords(game) : null;
  const fits = skills.filter((x) => !x.projects || x.projects.includes(project.id));
  const always = fits.filter((x) => x.mode === 'always');
  const whenFits = fits.filter((x) => x.mode === 'fits').length;
  const ownGuides = knowledge?.workspaces.filter((w) => w.own) ?? [];
  const guides = ownGuides.reduce((n, w) => n + w.entries, 0);
  const team = lead
    ? `${label(lead)} leads${chats.length > 1 ? `, ${count(chats.length - 1, 'other chat')} here` : ''}`
    : 'Nobody leads yet';
  const open = openTalk(talks, chats);
  const talk = open ? `${open.ready ? 'Waits for you' : 'Going on now'}: ${r.text(open.topic)}` : null;

  const unsaved = (
    <Card padded className="pj-now" testId="ov-unsaved">
      {diff && diff.files > 0 ? (
        <>
          <Tag>Not saved yet</Tag>
          <h2>{count(diff.files, 'file')} changed</h2>
          <p data-testid="ov-diff">
            {diff.added} {diff.added === 1 ? 'line' : 'lines'} added, {diff.removed} removed since the last save
          </p>
          {changer ? (
            <Button size="sm" onClick={lookAtChanges} testId="ov-look-changes">
              Look at them
            </Button>
          ) : (
            <p>Start a chat here to look through them.</p>
          )}
        </>
      ) : (
        <>
          <Tag>{diff === undefined ? 'Looking' : diff === null ? 'No history' : 'Saved'}</Tag>
          <h2>
            {diff === undefined ? 'What changed' : diff === null ? 'Changes are not kept track of' : 'Nothing to save'}
          </h2>
          <p data-testid="ov-diff">
            {diff === undefined
              ? 'Checking the folder...'
              : diff === null
                ? 'This folder has no Git, so Nightport can not say what changed. An AI can turn it on for you'
                : 'Nothing changed since the last save'}
          </p>
          {diff === null && here && (
            <Button
              size="sm"
              onClick={() =>
                onAsk(
                  'This folder has no Git history yet. Set one up: say first which files should be left out of it (build output, keys, large media), write the .gitignore, and ask me before the first commit.',
                )
              }
              testId="ov-start-git"
            >
              Ask an AI to turn it on
            </Button>
          )}
        </>
      )}
    </Card>
  );

  return (
    <Page
      title={r.name(project.name)}
      subtitle={
        <>
          {chats.length ? `${count(chats.length, 'chat')}. ` : 'No chats yet. '}
          {atWork > 0 && `${atWork} ${atWork === 1 ? 'is' : 'are'} working now. `}
          <span className="pj-path">{r.path(project.path)}</span>
        </>
      }
      back={{ label: 'Projects', onClick: onBack }}
      actions={
        <Button kind="main" icon="plus" disabled={gone} onClick={onNewChat} testId="ov-new-agent">
          New chat here
        </Button>
      }
      testId="project-overview"
    >
      {notice && (
        <Notice
          message={notice.words}
          tone={notice.tone}
          onUndo={notice.undo}
          onDismiss={() => setNotice(null)}
          testId="ov-notice"
        />
      )}
      {warning && (
        <Card padded tone={folder?.cloud && !gone ? 'default' : 'warn'} className="pj-folder" testId="ov-folder">
          <h2>{warning.title}</h2>
          <p>{warning.body}</p>
          {folder?.state !== 'here' && (
            <div className="pj-line">
              <Button size="sm" icon="refresh" onClick={data.lookAgain}>
                Look again
              </Button>
              {gone && here && (
                <Button size="sm" kind="quiet" onClick={onRemove}>
                  Take it off the list
                </Button>
              )}
            </div>
          )}
        </Card>
      )}

      <div className="pj-pair">
        <Card padded className="pj-now" testId="ov-needs">
          {firstWait ? (
            <>
              <StateMark state="waiting" label={waits.length > 1 ? `${waits.length} need you` : 'Needs you'} />
              <div data-testid={firstWait.testId}>
                <h2>{firstWait.title}</h2>
                <p>{firstWait.by}</p>
              </div>
              <Button size="sm" onClick={firstWait.look} testId="ov-look">
                Look
              </Button>
              {waitsShown.length > 0 && (
                <ul className="pj-also" data-testid="ov-approvals">
                  {waitsShown.map((w) => (
                    <li key={w.key} data-testid={w.testId}>
                      <span>
                        <b>{w.title}</b>
                        {w.by}
                      </span>
                      <Button size="sm" kind="quiet" aria-label={`Look at ${w.title}`} onClick={w.look}>
                        Look
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {moreWaits.length > waitsShown.length && (
                <Button size="sm" kind="quiet" onClick={() => setAllWaitingOf(project.id)}>
                  Show {moreWaits.length - waitsShown.length} more
                </Button>
              )}
            </>
          ) : (
            <>
              <Tag>Nothing waits</Tag>
              <h2>Nothing needs you here</h2>
              <p>A question from an AI, or work to look at, shows here first</p>
            </>
          )}
        </Card>
        {!gone && unsaved}
      </div>

      <Section title="Chats" testId="ov-agents">
        {sorted.length === 0 ? (
          <Card padded>
            <p className="pj-quiet">No chats here yet. A new one starts with this folder open.</p>
          </Card>
        ) : (
          <Card>
            {listed.map((c) => {
              const t = turnOf.get(c.id);
              const asks = Boolean(activity[c.id]?.waiting);
              const used = lastUsed(c);
              return (
                <div key={c.id} className="pj-chat" data-testid={`ov-agent-${c.id}`}>
                  <Row
                    leading={
                      <span className="ui-row-icon">
                        <ChatMark chat={c} size={18} />
                      </span>
                    }
                    title={label(c)}
                    subtitle={
                      <>
                        {ai(c)}.{' '}
                        {c.pausedAt
                          ? 'Paused'
                          : asks
                            ? 'Waits for your answer'
                            : t
                              ? t.activity.kind === 'quiet'
                                ? activityWords(t.activity, now)
                                : `${activityWords(t.activity)}, ${elapsed(t.startedAt, now)}`
                              : used
                                ? `Last used ${ago(used, now)}`
                                : 'Nothing asked yet'}
                      </>
                    }
                    trailing={
                      c.pausedAt ? undefined : asks ? (
                        <StateMark state="waiting" label="Needs you" />
                      ) : t?.activity.kind === 'quiet' ? (
                        <StateMark state="silent" />
                      ) : t ? (
                        <StateMark state="working" />
                      ) : undefined
                    }
                    chevron
                    onClick={() => onOpenChat(c.id)}
                    testId={`ov-open-${c.id}`}
                  />
                  {(t || c.pausedAt) && (
                    <Button
                      size="sm"
                      kind="quiet"
                      icon={c.pausedAt ? 'play' : 'pause'}
                      aria-label={`${c.pausedAt ? 'Go on with' : 'Pause'} ${label(c)}`}
                      onClick={() => setPaused(c.id, !c.pausedAt)}
                    >
                      {c.pausedAt ? 'Go on' : 'Pause'}
                    </Button>
                  )}
                </div>
              );
            })}
          </Card>
        )}
        {short && (
          <Button
            kind="quiet"
            size="sm"
            className="pj-start"
            onClick={() => setAllIdleOf(project.id)}
            testId="ov-agents-more"
          >
            Show {sorted.length - listed.length} more chats
          </Button>
        )}
      </Section>

      <Section title="In this project">
        <Card>
          {upgrade ? (
            <div data-testid="ov-studio-upgrade-banner">
              <Row
                icon="sparkle"
                title="There is more to set up than last time"
                subtitle={
                  <>
                    {news.slice(0, NEWS_SHOWN).join('. ')}
                    {news.length > NEWS_SHOWN ? `. ${news.length - NEWS_SHOWN} more in the review` : ''}
                    {news.length ? '. ' : ''}You see every change first
                  </>
                }
                trailing={
                  <>
                    <Button size="sm" kind="quiet" onClick={onDismissUpgrade} testId="ov-studio-upgrade-later">
                      Later
                    </Button>
                    <Button size="sm" onClick={onOpenSetup} testId="ov-studio-upgrade-review">
                      Look at it
                    </Button>
                  </>
                }
              />
            </div>
          ) : (
            here && (
              <Row
                icon="sparkle"
                title={isSetUp ? 'How this project is set up' : 'Set up this project'}
                subtitle={
                  isSetUp
                    ? workspaceTitles(studioStatus?.workspaces).join(', ') || 'Set up'
                    : 'Nightport looks at the folder and suggests what helps'
                }
                chevron
                disabled={gone}
                onClick={() => setPopup('setup')}
                testId="ov-game-studio"
              />
            )
          )}
          <Row
            icon="image"
            title="Files and media"
            subtitle={mediaWords(assets)}
            chevron
            onClick={onOpenFiles}
            testId="ov-open-assets"
          />
          <Row
            icon="undo"
            title="Undo to an earlier point"
            subtitle={
              points.length
                ? `${count(points.length, 'saved copy', 'saved copies')}, the last from ${ago(points[0]!.at, now)}`
                : 'Nothing to go back to yet'
            }
            chevron
            onClick={() => setPopup('points')}
            testId="ov-checkpoints"
          />
          {here && (
            <Row
              icon="check"
              title="Checks"
              subtitle={gameWords ? gameWords.text : ownChecksWords(runs, now)}
              trailing={gameWords?.tone === 'bad' ? <Tag tone="danger">Look at it</Tag> : undefined}
              chevron
              disabled={gone}
              onClick={() => setPopup('checks')}
              testId="ov-checks"
            />
          )}
          <Row icon="users" title="Team up" subtitle={team} chevron onClick={onOpenTeam} testId="ov-team" />
          <Row
            icon="opinion"
            title="Talk it over"
            subtitle={talk ?? 'Several AIs discuss a question and give you one answer'}
            chevron
            onClick={onTalk}
            testId="ov-talk"
          />
          {ship && (
            <Row
              icon="arrowRight"
              title={ships === 'game' ? 'Get it ready for Steam' : 'Get it ready for the stores'}
              subtitle={
                <span data-testid="ov-ship-count">
                  {ship.done} of {ship.total} things done{ship.next ? `. Next: ${ship.next}` : ''}
                </span>
              }
              chevron
              onClick={onOpenStores}
              testId="ov-progress"
            />
          )}
        </Card>
      </Section>

      <Fold summary="More about this project" testId="ov-more">
        <Card>
          <Row
            icon="notes"
            title="Memory"
            subtitle="What your AIs remember about this project"
            chevron
            onClick={onOpenMemory}
            testId="ov-memory"
          />
          <Row
            icon="bolt"
            title="Skills"
            subtitle={
              always.length > 0
                ? `Always ready in new chats here: ${always.map((x) => x.title).join(', ')}${whenFits ? `. ${whenFits} more are read when they fit` : ''}`
                : whenFits > 0
                  ? `${count(whenFits, 'skill is', 'skills are')} read when what you ask fits`
                  : 'No skill is on'
            }
            chevron
            onClick={onOpenSkills}
            testId="ov-skills"
          />
          {here && knowledge && knowledge.entries > 0 && (
            <div data-testid="ov-knowledge">
              <Row
                icon="book"
                title="Guides"
                subtitle={
                  guides > 0
                    ? `${guides} built-in ${guides === 1 ? 'guide fits' : 'guides fit'} this kind of project: ${ownGuides.map((w) => w.title).join(', ')}`
                    : `${knowledge.entries} built-in guides on building software`
                }
                chevron
                onClick={onOpenKnowledge}
                testId="ov-open-knowledge"
              />
            </div>
          )}
        </Card>
        <Lately data={data} labelOf={(id) => (byId.has(id) ? label(byId.get(id)!) : null)} />
        {ships === 'mobile' ? (
          <Phone data={data} onError={onError} />
        ) : (
          <Picture data={data} onOpenFiles={onOpenFiles} />
        )}
        {here && (
          <div className="pj-line">
            <Button size="sm" kind="quiet" onClick={onRemove} testId="ov-remove">
              Take this project off the list
            </Button>
          </div>
        )}
      </Fold>

      {popup === 'setup' && (
        <SetUpDialog
          project={project}
          onDone={setUpDone}
          onMore={() => {
            setPopup(null);
            onOpenSetup();
          }}
          onClose={() => setPopup(null)}
        />
      )}
      {popup === 'checks' && (
        <ChecksDialog
          project={project}
          game={game}
          onPage={onOpenChecks}
          onHelp={onAsk}
          onClose={() => setPopup(null)}
        />
      )}
      {popup === 'points' && (
        <Dialog
          title="Undo to an earlier point"
          subtitle="Your files go back to how they were then. You can come forward again."
          onClose={() => setPopup(null)}
          testId="points"
          footer={<Button onClick={() => setPopup(null)}>Close</Button>}
        >
          {points.length === 0 ? (
            <p className="pj-quiet">
              Nightport saves a copy before each message that changes files. No chat here has changed one yet.
            </p>
          ) : (
            <Card>
              {points.slice(0, POINTS_LISTED).map((point) => (
                <Row
                  key={`${point.chat.id}-${point.messageId === null ? 'copy' : 'turn'}-${point.id}`}
                  title={r.text(point.label)}
                  subtitle={`${label(point.chat)}, ${ago(point.at, now)}`}
                  trailing={
                    <Button
                      size="sm"
                      disabled={activity[point.chat.id]?.busy}
                      aria-label={`Put back: ${r.text(point.label)}`}
                      onClick={() => void goBack(point)}
                    >
                      {activity[point.chat.id]?.busy ? 'It is working' : 'Put back'}
                    </Button>
                  }
                />
              ))}
            </Card>
          )}
          {points.length > POINTS_LISTED && (
            <p className="pj-quiet">These are the newest. The older ones are in each chat.</p>
          )}
        </Dialog>
      )}
      {undoAt && (
        <UndoDialog
          chat={undoAt.chat}
          items={[]}
          busy={activity[undoAt.chat.id]?.busy === true}
          before={undoAt.messageId}
          onClose={() => setUndoAt(null)}
          onDone={data.wentBack}
        />
      )}
    </Page>
  );
}

type Data = ReturnType<typeof useProjectData>;

function Block({
  title,
  actions,
  testId,
  children,
}: {
  title: string;
  actions?: ReactNode;
  testId: string;
  children: ReactNode;
}) {
  return (
    <section className="pj-block" data-testid={testId}>
      <div className="pj-line">
        <h3>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** The files the chats wrote while the app ran, and the newest media. */
function Lately({ data, labelOf }: { data: Data; labelOf(chatId: number): string | null }) {
  const r = useRedactor();
  const { changes, assets, now } = data;
  const newest = (assets ?? []).slice(0, 4);
  return (
    <Block title="Changed lately" testId="ov-changes">
      {changes.length === 0 && newest.length === 0 && (
        <p className="pj-quiet">Files your AIs write show here as they happen.</p>
      )}
      {changes.length > 0 && (
        <ul className="pj-files">
          {changes.map((e) => (
            <li key={`${e.chatId}-${e.timestamp}-${e.target}`}>
              <b title={r.path(e.target)}>{r.text(base(e.target))}</b>
              <span>
                {labelOf(e.chatId) ?? aiName({ provider: e.provider as Chat['provider'] })}, {ago(e.timestamp, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {newest.length > 0 && (
        <p className="pj-quiet" data-testid="ov-recent-assets">
          Newest media: {newest.map((a) => r.name(a.name)).join(', ')}
        </p>
      )}
    </Block>
  );
}

/** A phone app's phone: whether one is there, and its screen when asked for. */
function Phone({ data, onError }: { data: Data; onError(message: string): void }) {
  const r = useRedactor();
  const { android, now } = data;
  const [shot, setShot] = useState<{ url: string; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const device = phoneOf(android);
  const capture = async () => {
    setBusy(true);
    try {
      const made = await unwrap(api.android.screenshot({ serial: device!.serial }));
      setShot({ url: made.dataUrl, at: Date.now() });
    } catch (e) {
      onError(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Block
      title="The app on a phone"
      testId="ov-live"
      actions={
        device && (
          <Button size="sm" icon="image" disabled={busy} onClick={() => void capture()} testId="ov-capture">
            {busy ? 'Taking it...' : 'Show its screen'}
          </Button>
        )
      }
    >
      <p className="pj-quiet" data-testid="ov-device-state">
        {r.text(phoneWords(android))}
      </p>
      {shot && (
        <figure className="pj-picture is-phone">
          <img
            src={shot.url}
            alt={`The screen of ${r.text(device?.model ?? 'the phone')}`}
            className="recording-cover"
          />
          <figcaption>Taken {ago(shot.at, now)}</figcaption>
        </figure>
      )}
    </Block>
  );
}

function Picture({ data, onOpenFiles }: { data: Data; onOpenFiles(): void }) {
  const r = useRedactor();
  const { picture, assets } = data;
  return (
    <Block
      title="Latest picture"
      testId="ov-live"
      actions={
        <Button size="sm" kind="quiet" onClick={onOpenFiles}>
          All files and media
        </Button>
      }
    >
      {picture ? (
        <figure className="pj-picture">
          <img src={picture.url} alt={r.name(picture.name)} className="recording-cover" />
          <figcaption>{r.name(picture.name)}</figcaption>
        </figure>
      ) : (
        <p className="pj-quiet" data-testid="ov-no-picture">
          {assets === null ? 'Looking for pictures...' : "None yet. Pictures in the project's assets folder show here."}
        </p>
      )}
    </Block>
  );
}
