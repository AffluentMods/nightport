// A talk that is going, or is over: what needs me and the answer on top, then each one in a row with what it says,
// a place to join in, and everything they said under a fold.
import { useState } from 'react';
import type { HuddleState } from '../../../electron/shared/types';
import { PROVIDER_NAMES } from '../../../electron/shared/types';
import { HUDDLE_EXTEND_WINDOW_MS, HUDDLE_LIMIT_MS } from '../../../electron/chat/huddle';
import { api, unwrap } from '../../api';
import { partitionHuddleMembers } from '../../components/huddleMembers';
import { Markdown } from '../../components/Markdown';
import { CardGuard } from '../../components/CardGuard';
import { PermissionCard } from '../../components/PermissionCard';
import { LinkChatContext } from '../../components/snippetContext';
import { parseHuddleReply, standingOf } from '../../huddle-stand';
import { Button, Card, Icon, Menu, Page, Tag, type MenuItem } from '../../ui';
import { CopyText } from './CopyText';
import { Busy } from './Face';
import { useSeatInfo } from './seats';
import { AddOne, MadeFiles, Member, Say } from './TalkParts';
import { TalkLog } from './TalkLog';
import { headlineOf, noteWords, openWords, standsNow, talkSub, titleOf } from './talk-words';
import type { Talk } from './useTalk';

const MORE_MINUTES = HUDDLE_LIMIT_MS / 60_000;
/** An answer longer than this is cut, with a button for all of it. */
const ANSWER_LONG = 900;

export function TalkLive({
  t,
  state,
  onNew,
  onSearchAll,
  onBack,
}: {
  t: Talk;
  state: HuddleState;
  /** Another question, for the same ones. */
  onNew(): void;
  onSearchAll?(): void;
  onBack?(): void;
}) {
  const { running, rec, nameOf } = t;
  const plan = state.mode === 'plan';
  const agreed = state.status === 'agreed';
  const info = useSeatInfo(t.inRoom, `${state.round}:${state.status}`);
  const { online, offline } = partitionHuddleMembers(t.inRoom, state.out);
  const standing = running ? standingOf(state) : standsNow(state);
  const open = standing?.open ?? [];
  /** Points I left to them: no more choice for me there. */
  const [settled, setSettled] = useState<Set<string>>(new Set());
  const askings = t.inRoom.flatMap((m) => (t.live[m.id]?.asking ?? []).map((p) => ({ m, p })));
  /** The answer on top: the last one written, unless I said something after it. */
  const last = state.entries.findLast((e) => e.kind === 'outcome' || e.from === 'affluent');
  const answer = !running && !state.concluding && last?.kind === 'outcome' ? last : null;
  const [finishing, setFinishing] = useState(false);
  const finish = () => {
    if (finishing) return;
    setFinishing(true);
    void unwrap(api.huddle.finish({ id: state.id }))
      .then(t.setState)
      .catch(t.report)
      .finally(() => setFinishing(false));
  };
  const lastMinutes = running && !state.paused && state.endsAt - t.now <= HUDDLE_EXTEND_WINDOW_MS;
  const pause = () => {
    const was = state.paused;
    void unwrap(was ? api.huddle.resume({ id: state.id }) : api.huddle.pause({ id: state.id }))
      .then(() => t.setState((s) => (s && s.id === state.id ? { ...s, paused: !was } : s)))
      .catch(t.report);
  };
  const more: MenuItem[] = [
    {
      id: 'pause',
      label: state.paused ? 'Go on with the next round' : 'Pause after this round',
      ...(state.paused ? {} : { detail: 'Answers that are coming finish, and the clock stops' }),
      icon: state.paused ? 'play' : 'pause',
      testId: 'huddle-pause',
      run: pause,
    },
    {
      id: 'stop',
      label: 'Stop without an answer',
      detail: 'What they said stays, and you can go on later',
      icon: 'stop',
      danger: true,
      testId: 'huddle-stop',
      run: () => t.act(api.huddle.stop({ id: state.id })),
    },
  ];

  /** I settle a point: in the words the AIs know each other by. */
  const settle = (id: number, point: string, take: boolean) => {
    const c = t.byId.get(id);
    const who = !c ? 'the other one' : c.provider === 'api' ? nameOf(id) : PROVIDER_NAMES[c.provider];
    void t.decide(
      take
        ? `I decided: ${who} is right about this: "${point}". Take it as settled and go on from there.`
        : `I decided: we leave ${who}'s point aside: "${point}". Take what the others said as settled and go on from there.`,
    );
  };
  const points = open.length > 0 && (
    <Card padded testId="huddle-stand" className="talk-open">
      <h2>{openWords({ agree: standing?.agree ?? [], open })}</h2>
      {open.map((o) => (
        <div key={o.id} className="talk-point">
          <p>
            <strong>{nameOf(o.id)}</strong>
            {o.point ? `: ${rec.text(o.point)}` : " doesn't agree yet, and didn't say why."}
          </p>
          {o.point && !settled.has(`${o.id}:${o.point}`) && (
            <div className="tu-buttons">
              <Button
                size="sm"
                disabled={t.sending}
                onClick={() => settle(o.id, o.point, true)}
                title="Tells all of them that this is settled. They get one more round."
                testId={`huddle-side-with-${o.id}`}
              >
                Go with {nameOf(o.id)}
              </Button>
              <Button
                size="sm"
                disabled={t.sending}
                onClick={() => settle(o.id, o.point, false)}
                title="Tells all of them to leave this point. They get one more round."
                testId={`huddle-leave-${o.id}`}
              >
                Leave it aside
              </Button>
              {running && (
                <Button
                  kind="quiet"
                  size="sm"
                  onClick={() => setSettled((cur) => new Set(cur).add(`${o.id}:${o.point}`))}
                  testId={`huddle-settle-${o.id}`}
                >
                  Let them settle it
                </Button>
              )}
            </div>
          )}
        </div>
      ))}
      {!running && state.ready && (
        <div className="tu-buttons">
          <Button kind="main" disabled={finishing} onClick={finish} testId="huddle-finish">
            {plan ? 'Write up the plan anyway' : 'Write up the answer anyway'}
          </Button>
          <Button onClick={onNew} testId="huddle-new">
            Ask them something else
          </Button>
        </div>
      )}
    </Card>
  );

  /** Over, with nothing written yet: agreed on a plan, or stopped before they agreed. */
  const ending = (
    <Card padded tone={state.ready && agreed ? 'ok' : 'default'} testId="huddle-ending">
      <p className="talk-ending-words">
        {!state.ready
          ? lastNote(state) || 'It ended without an answer.'
          : !agreed
            ? 'They stopped before all of them agreed.'
            : plan
              ? 'They agree on a plan. Nothing has started yet.'
              : 'They agree.'}
      </p>
      <div className="tu-buttons">
        {state.ready && (
          <Button kind="main" disabled={finishing} onClick={finish} testId="huddle-finish">
            {plan ? (agreed ? 'Start the plan' : 'Write up the plan anyway') : 'Write up the answer'}
          </Button>
        )}
        <Button onClick={onNew} testId="huddle-new">
          Ask them something else
        </Button>
      </div>
    </Card>
  );

  return (
    <Page
      title={<span title={rec.text(state.topic)}>{rec.text(titleOf(state.topic))}</span>}
      subtitle={
        <span data-testid="huddle-status">
          {talkSub(
            state,
            t.now,
            online.map((m) => nameOf(m.id)),
          )}
        </span>
      }
      testId="huddle"
      {...(onBack ? { back: { label: 'Team up', onClick: onBack } } : {})}
      actions={
        running ? (
          <>
            {lastMinutes && (
              <Button icon="plus" onClick={() => t.act(api.huddle.extend({ id: state.id }))} testId="huddle-extend">
                {MORE_MINUTES} more minutes
              </Button>
            )}
            {state.paused && (
              <Button icon="play" onClick={pause} testId="huddle-resume">
                Go on
              </Button>
            )}
            <Button
              icon="stop"
              onClick={() => t.act(api.huddle.stop({ id: state.id, sumUp: true }))}
              testId="huddle-sum-up"
            >
              Stop and sum up
            </Button>
            <Menu label="More for this talk" items={more} className="tu-more" testId="huddle-menu">
              <Icon name="more" size={18} />
            </Menu>
          </>
        ) : undefined
      }
    >
      <div className="talk-live" onDragOver={(e) => e.preventDefault()} onDrop={t.onDrop}>
        <CardGuard keys={askings.map(({ p }) => p.requestId)} label="What they ask">
          {askings.map(({ m, p }) => (
            <PermissionCard
              key={p.requestId}
              request={p}
              providerName={nameOf(m.id)}
              cwd={m.worktreePath ?? undefined}
              onAnswer={(a) =>
                unwrap(api.chats.answerPermission({ chatId: t.workIn(m.id), requestId: p.requestId, ...a })).catch(
                  t.report,
                )
              }
            />
          ))}
        </CardGuard>
        {/* Said once when it changes, not every second with the clock. */}
        <p className="visually-hidden" role="status">
          {running ? `Round ${state.round}` : state.concluding ? 'The answer is being written' : 'They are done'}
        </p>
        {state.concluding && (
          <Card padded tone="ok" testId="huddle-writing-up">
            <div className="talk-writing">
              <Busy />
              <p>
                {t.scribeId !== null ? nameOf(t.scribeId) : 'One of them'} writes {plan ? 'the plan up' : 'the answer'}{' '}
                now. You can leave this page: it stays here.
              </p>
            </div>
          </Card>
        )}
        {answer && <Answer t={t} state={state} text={answer.text} by={answer.by} agreed={agreed} onNew={onNew} />}
        {running ? points : !state.concluding && !answer && (points || ending)}

        <section aria-label={running ? 'Who is talking' : 'What each one said'} data-testid="huddle-live">
          {!running && <h2 className="tu-h">What each one said</h2>}
          <Card>
            {online.map((m) => (
              <Member key={m.id} t={t} state={state} m={m} info={info} canLeave={online.length > 2} />
            ))}
            {offline.length > 0 && (
              <div data-testid="huddle-offline-members">
                {offline.map((m) => (
                  <Member key={m.id} t={t} state={state} m={m} info={info} canLeave={false} />
                ))}
              </div>
            )}
            <AddOne t={t} state={state} />
          </Card>
        </section>

        <MadeFiles t={t} state={state} />
        <Say t={t} state={state} count={online.length} />
        <TalkLog t={t} onSearchAll={onSearchAll} />
      </div>
    </Page>
  );
}

const lastNote = (state: HuddleState): string =>
  noteWords(state.entries.findLast((e) => e.from === 'nightport' && !e.kind && e.to === undefined)?.text ?? '');

/** The answer on top: its own first sentence as the headline, and what to do with it. */
function Answer({
  t,
  state,
  text,
  by,
  agreed,
  onNew,
}: {
  t: Talk;
  state: HuddleState;
  text: string;
  by: number | undefined;
  agreed: boolean;
  onNew(): void;
}) {
  const [all, setAll] = useState(false);
  const plan = state.mode === 'plan';
  const view = parseHuddleReply(text);
  const { headline, rest } = headlineOf(view.body || view.label || text);
  const long = rest.length > ANSWER_LONG;
  // An agreed plan starts by itself once it is written up: there is nothing left to press.
  const started = plan && agreed;
  return (
    <Card padded tone={agreed ? 'ok' : 'default'} testId="huddle-outcome" className="talk-answer">
      <Tag tone={agreed ? 'ok' : 'warn'}>{agreed ? 'They agree' : "They didn't all agree"}</Tag>
      <h2>{headline ? t.rec.text(headline) : plan ? 'The plan' : 'Their answer'}</h2>
      {rest && (
        <div className={`talk-answer-body${long && !all ? ' cut' : ''}`}>
          <LinkChatContext.Provider value={by !== undefined ? t.workIn(by) : state.chatId}>
            <Markdown text={rest} />
          </LinkChatContext.Provider>
        </div>
      )}
      {long && (
        <Button kind="quiet" size="sm" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? 'Show less' : 'Show all of it'}
        </Button>
      )}
      {started && <p className="tu-hint">The work on it has started.</p>}
      <div className="tu-buttons">
        {by !== undefined &&
          (started ? (
            <Button kind="main" onClick={() => t.onOpenChat(state.chatId ?? by)} testId="huddle-open-work">
              Open the chat
            </Button>
          ) : (
            <Button
              kind="main"
              onClick={() => t.buildIt(by)}
              title={`Opens the chat of ${t.nameOf(by)} with the words ready to send`}
              testId="huddle-build"
            >
              Build it
            </Button>
          ))}
        <Button onClick={onNew} testId="huddle-new">
          Ask them something else
        </Button>
        <CopyText text={view.copyText} what="the answer" size="md" testId="huddle-copy" />
      </div>
    </Card>
  );
}
