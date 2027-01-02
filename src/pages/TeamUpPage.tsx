// Team up: one place with the four ways several AIs work on the same thing, each with what it does and when it helps.
// Under them, only when there is any: what is going on now and what came before.
import { useEffect, useState } from 'react';
import { isBroadcastActive, type BroadcastSnapshot } from '../../electron/shared/broadcast';
import type { CompareSummary } from '../../electron/shared/compare';
import type { HuddleSummary, Project, Team } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Card, ChoiceCard, Fold, Page, Row, StateMark, type WorkState } from '../ui';
import './TeamUpPage.css';
import { shownAi } from './team/names';
import { listed, titleOf } from './team/talk-words';
import { toldWords } from './team/told';
import { partsOf } from './team/work-words';

/** Earlier ones shown before the rest. */
const MOST = 4;

export interface TeamUpPageProps {
  /** On the computer itself; the phone's page has only what it can do. */
  here: boolean;
  talks: readonly HuddleSummary[];
  teams: readonly { team: Team; name: string; project: Project }[];
  /** The last message told to several chats, while it is kept. */
  told: BroadcastSnapshot | null;
  /** It had already finished when Nightport started. */
  toldBefore?: boolean;
  onTalkItOver(): void;
  onSplitTheWork(): void;
  onTrySideBySide(): void;
  onTellSeveralChats(): void;
  /** How each chat is doing with the last message told. */
  onOpenTold(): void;
  onOpenTalk(talk: HuddleSummary): void;
  onOpenTeam(team: Team): void;
  onOpenCompare(id: string): void;
}

interface Going {
  key: string;
  title: string;
  words: string;
  state: WorkState;
  label: string;
  open(): void;
}

function talkState(h: HuddleSummary): Pick<Going, 'state' | 'label'> {
  if (h.ready) return { state: 'waiting', label: 'Needs you' };
  if (h.status !== 'running') return { state: 'finished', label: 'Over' };
  return h.paused ? { state: 'waiting', label: 'Paused' } : { state: 'working', label: 'Talking' };
}

function teamState(team: Team): Pick<Going, 'state' | 'label'> {
  if (team.tasks.some((t) => t.state === 'stuck')) return { state: 'failed', label: 'Stuck' };
  if (team.paused) return { state: 'waiting', label: team.paused === 'me' ? 'Paused' : 'Waits for you' };
  return team.tasks.some((t) => t.state === 'doing' || t.state === 'check')
    ? { state: 'working', label: 'Working' }
    : { state: 'finished', label: 'Nothing to do' };
}

export function TeamUpPage(props: TeamUpPageProps) {
  const { here, talks, teams, told, toldBefore = false } = props;
  const rec = useRedactor();
  const [compares, setCompares] = useState<CompareSummary[]>([]);
  useEffect(() => {
    if (!here) return;
    let alive = true;
    void unwrap(api.compare.list())
      .then((list) => alive && setCompares(list))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [here]);

  const was = (words: string) => <span className="team-up-was">Was: {words}</span>;
  const talkRow = (h: HuddleSummary): Going => ({
    key: `talk-${h.id}`,
    title: rec.text(titleOf(h.topic)),
    words: 'Talk it over',
    ...talkState(h),
    open: () => props.onOpenTalk(h),
  });
  const going = (h: HuddleSummary) => Boolean(h.ready) || h.status === 'running';
  const toldRow: Going[] = told
    ? [
        {
          key: 'told',
          title: rec.text(titleOf(told.text)),
          words: `Tell several chats. ${toldWords(told)}`,
          state: isBroadcastActive(told) ? 'working' : 'finished',
          label: isBroadcastActive(told) ? 'Working' : 'Over',
          open: props.onOpenTold,
        },
      ]
    : [];
  const now: Going[] = [
    ...talks.filter(going).map(talkRow),
    ...teams.map(({ team, name, project }): Going => {
      const { done, all } = partsOf(team.tasks);
      const far = all ? `${done} of ${all} ${all === 1 ? 'part' : 'parts'} done` : 'No parts yet';
      return {
        key: `team-${team.id}`,
        title: rec.name(name),
        words: `Split the work, ${rec.name(project.name)}. ${far}`,
        ...teamState(team),
        open: () => props.onOpenTeam(team),
      };
    }),
    ...(toldBefore ? [] : toldRow),
  ];
  const earlier: Going[] = [
    ...talks.filter((h) => !going(h)).map(talkRow),
    ...(toldBefore ? toldRow : []),
    ...compares.map(
      (r): Going => ({
        key: `compare-${r.id}`,
        title: rec.text(titleOf(r.task)),
        words: `Try it side by side, ${listed(r.names.map((n) => shownAi(rec, n)))}`,
        state: r.kept === null ? 'waiting' : 'finished',
        label: r.kept === null ? 'None kept yet' : 'One kept',
        open: () => props.onOpenCompare(r.id),
      }),
    ),
  ];
  const rows = (list: readonly Going[]) =>
    list.map((g) => (
      <Row
        key={g.key}
        title={g.title}
        subtitle={g.words}
        trailing={<StateMark state={g.state} label={g.label} />}
        chevron
        onClick={g.open}
        testId={`team-up-${g.key}`}
      />
    ));

  return (
    <Page
      title="Team up"
      subtitle="More than one AI on the same thing. Pick how they should work."
      testId="team-up-page"
    >
      <div className="team-up-list">
        <ChoiceCard
          icon="opinion"
          title="Talk it over"
          subtitle="They discuss a question and give you one answer"
          note="Good for decisions"
          trailing={was('Huddle')}
          chevron
          onClick={props.onTalkItOver}
          testId="team-up-talk"
        />
        {here && (
          <>
            <ChoiceCard
              icon="branch"
              title="Split the work"
              subtitle="One leads, the others each do a part, and it checks the result"
              note="Good for bigger jobs"
              trailing={was('Team, Hivemind, Crew')}
              chevron
              onClick={props.onSplitTheWork}
              testId="team-up-split"
            />
            <ChoiceCard
              icon="compare"
              title="Try it side by side"
              subtitle="Each makes its own version. You keep the best"
              note="Good for design and hard bugs"
              trailing={was('Compare')}
              chevron
              onClick={props.onTrySideBySide}
              testId="team-up-compare"
            />
            <ChoiceCard
              icon="send"
              title="Tell several chats the same thing"
              subtitle="One message, many chats"
              note="Good for a rule that changed"
              trailing={was('Broadcast')}
              chevron
              onClick={props.onTellSeveralChats}
              testId="team-up-tell"
            />
          </>
        )}
      </div>
      <p className="team-up-footnote">
        Two AIs use about twice as much of your plans as one.{!here && ' The other ways are on your computer.'}
      </p>
      {now.length > 0 && (
        <section aria-labelledby="team-up-now">
          <h2 className="team-up-h" id="team-up-now">
            Going on now
          </h2>
          <Card testId="team-up-going">{rows(now)}</Card>
        </section>
      )}
      {earlier.length > 0 && (
        <section aria-labelledby="team-up-before">
          <h2 className="team-up-h" id="team-up-before">
            Earlier
          </h2>
          <Card testId="team-up-earlier">{rows(earlier.slice(0, MOST))}</Card>
          {earlier.length > MOST && (
            <Fold summary={`${earlier.length - MOST} more`}>
              <Card>{rows(earlier.slice(MOST))}</Card>
            </Fold>
          )}
        </section>
      )}
    </Page>
  );
}
