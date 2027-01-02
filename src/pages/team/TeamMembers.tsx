// Who is on a team: the lead and the others, one more to add, and what the lead may do without asking me.
import { useId, useState } from 'react';
import type { TrioAccount } from '../../../electron/chat/trio';
import type { Chat, Result, Team } from '../../../electron/shared/types';
import { quietWords } from '../../../electron/shared/activity-words';
import { api } from '../../api';
import type { ChatActivity } from '../../components/Sidebar';
import { useModelChoices } from '../../modelChoices';
import { useRedactor } from '../../recording';
import { MAX_BUILDERS, canJoin, missingAis, missingWords, teamOf, toSeat, useTeams, type SeatKey } from '../../teams';
import { Button, Card, Menu, Row, Switch } from '../../ui';
import { Face } from './Face';
import { SeatSelect } from './SeatSelect';

export function TeamMembers({
  team,
  chats,
  claudeAccounts,
  activity,
  busy,
  whoIs,
  act,
  onOpenChat,
}: {
  team: Team;
  chats: readonly Chat[];
  claudeAccounts: TrioAccount[];
  activity: Readonly<Record<number, ChatActivity>>;
  busy: boolean;
  whoIs(id: number): string | null;
  /** Does it, reads the team again, and says whether it worked. */
  act(call: Promise<Result<unknown>>): Promise<boolean>;
  onOpenChat(chatId: number): void;
}) {
  const base = useId();
  const rec = useRedactor();
  const teams = useTeams();
  const { choices, connected } = useModelChoices(claudeAccounts);
  const [adding, setAdding] = useState(false);
  const [seat, setSeat] = useState<SeatKey>('');
  const free = chats.filter(
    (c) => canJoin(c.provider) && c.helperOf === null && !c.worktreePath && !teamOf(teams, c.id),
  );
  const notThere = adding ? missingWords(missingAis([seat], choices, connected, free, ['this place'])) : null;
  const add = async () => {
    const s = toSeat(seat, new Map(choices.map((c) => [c.key, c.spec])));
    if (s && (await act(api.teams.addBuilder({ id: team.id, seat: s })))) {
      setAdding(false);
      setSeat('');
    }
  };
  const row = (id: number, leads: boolean) => {
    const c = chats.find((x) => x.id === id);
    const t = team.tasks.find((x) => x.chatId === id && x.state === 'doing');
    const stuck = team.tasks.find((x) => x.chatId === id && x.state === 'stuck');
    const who = whoIs(id) ?? `Chat ${id}`;
    const job = team.jobs[id]?.name || c?.teamRoleName?.trim();
    const quiet = activity[id]?.quiet;
    const now = quiet
      ? quietWords(quiet)
      : t
        ? `On "${rec.text(t.title)}"`
        : c?.pausedAt
          ? 'Paused'
          : stuck
            ? `Stuck on "${rec.text(stuck.title)}"`
            : 'Nothing to do right now';
    return (
      <Row
        key={id}
        leading={
          <Face
            who={{ provider: c?.provider ?? 'api', claudeAccount: c?.claudeAccount ?? null, profileId: c?.profileId }}
          />
        }
        title={leads && !who.startsWith('The lead') ? `${who} leads` : who}
        subtitle={leads ? 'Hands out the parts and checks them' : job && !who.startsWith(job) ? `${job}. ${now}` : now}
        trailing={
          <span className="work-side">
            <Button size="sm" onClick={() => onOpenChat(id)} aria-label={`Open the chat of ${who}`}>
              Open chat
            </Button>
            {!leads && (
              <Menu
                label={`More for ${who}`}
                testId={`team-builder-menu-${id}`}
                items={[
                  {
                    id: 'lead',
                    label: 'Make it the lead',
                    icon: 'star',
                    disabled: !c || !canJoin(c.provider),
                    testId: `team-make-lead-${id}`,
                    run: () => void act(api.teams.setLead({ id: team.id, chatId: id })),
                  },
                  {
                    id: 'off',
                    label: 'Take it off the team',
                    detail: t ? 'It finishes its part first' : 'Its chat stays',
                    icon: 'x',
                    testId: `team-take-off-${id}`,
                    run: () => void act(api.teams.removeBuilder({ id: team.id, chatId: id })),
                  },
                ]}
              />
            )}
          </span>
        }
        testId={leads ? 'team-lead-row' : `team-builder-row-${id}`}
      />
    );
  };
  const full = team.builders.length >= MAX_BUILDERS;
  return (
    <Card>
      {team.leadChatId !== null && row(team.leadChatId, true)}
      {team.builders.map((b) => row(b, false))}
      {adding ? (
        <div className="work-adding">
          <div className="seat-field">
            <label htmlFor={`${base}add`}>Who joins</label>
            <SeatSelect
              id={`${base}add`}
              value={seat}
              onPick={setSeat}
              choices={choices}
              connected={connected}
              chats={free}
              testId="team-add-seat"
            />
          </div>
          {notThere && (
            <p className="seat-note" role="status" data-testid="team-add-missing">
              {notThere}
            </p>
          )}
          <div className="tu-buttons">
            <Button size="sm" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button
              kind="main"
              size="sm"
              disabled={!seat || busy || Boolean(notThere)}
              onClick={() => void add()}
              testId="team-add-ok"
            >
              Add to the team
            </Button>
          </div>
        </div>
      ) : (
        <Row
          icon="plus"
          title="Add one more"
          {...(full ? { subtitle: 'The team is full' } : {})}
          disabled={busy || full}
          onClick={() => setAdding(true)}
          testId="team-board-add"
        />
      )}
      <Row
        title="The lead may ask other AIs for ideas"
        subtitle="In short talks that end by themselves, up to 5 a day. Off: it asks you each time"
        trailing={
          <Switch
            label="The lead may ask other AIs for ideas"
            checked={team.ideas}
            disabled={busy}
            onChange={(ideas) => void act(api.teams.setIdeas({ id: team.id, ideas }))}
            testId="team-board-ideas"
          />
        }
      />
      {team.stopAt !== null && (
        <Row
          title={`Stops and asks you at ${team.stopAt}%`}
          subtitle="When a weekly plan the team uses gets that full"
        />
      )}
    </Card>
  );
}
