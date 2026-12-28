// Setting up a team in the New team dialog: who leads, who does what (new chats, or ones that are here
// already), and how they work. The dialog keeps the draft and creates it.
import type { Chat } from '../../electron/shared/types';
import type { ModelChoice } from '../modelChoices';
import { useRedactor } from '../recording';
import { GAME_ROLES, MAX_BUILDERS, TEAM_ROLES, canJoin, chatSeat, newSeat, roleOf, type SeatKey } from '../teams';
import { useModelName } from './ChatMark';
import { Icon, ModelIcon } from './Icon';
import './team.css';
import { Select } from './Select';

export interface TeamDraft {
  lead: SeatKey;
  /** `role`: one of TEAM_ROLES or GAME_ROLES. */
  builders: { seat: SeatKey; role: string }[];
}

export interface TeamRulesDraft {
  planFirst: boolean;
  ideas: boolean;
  stopAt: number | null;
}

/** A chat by its title, and its job when the title doesn't say it. */
const seatName = (c: Chat, title: string) => {
  const job = c.teamRoleName?.trim();
  return job && !title.toLowerCase().includes(job.toLowerCase()) ? `${title}, ${job}` : title;
};

/** One place on a team: a new chat on one of my models, or a chat I already have. */
export function SeatSelect({
  value,
  onPick,
  label,
  id,
  choices,
  connected,
  chats,
  taken = [],
  testId,
}: {
  value: SeatKey;
  onPick(key: SeatKey): void;
  label?: string;
  id?: string;
  choices: readonly ModelChoice[];
  connected: Record<string, boolean>;
  chats: readonly Chat[];
  /** The places picked elsewhere: a chat has only one. */
  taken?: readonly SeatKey[];
  testId?: string;
}) {
  const r = useRedactor();
  const modelName = useModelName();
  const model = choices.find((c) => newSeat(c.key) === value);
  const chat = chats.find((c) => chatSeat(c.id) === value);
  const provider = model?.provider ?? chat?.provider;
  return (
    <span className="team-seat">
      <span className="team-seat-icon" aria-hidden="true">
        {provider ? (
          <ModelIcon provider={provider} account={chat?.claudeAccount} size={15} />
        ) : (
          <Icon name="plus" size={14} />
        )}
      </span>
      <Select
        id={id}
        aria-label={label}
        value={value}
        onChange={(e) => onPick(e.target.value)}
        data-testid={testId}
        className="team-seat-select"
      >
        {!value && <option value="">Choose who</option>}
        <optgroup label="New chat">
          {choices
            .filter((c) => canJoin(c.provider))
            .map((c) => (
              <option key={c.key} value={newSeat(c.key)}>
                {c.label}
                {connected[c.key] === false ? ' (not connected)' : ''}
              </option>
            ))}
        </optgroup>
        {chats.some((c) => canJoin(c.provider)) && (
          <optgroup label="Chats already here">
            {chats
              .filter((c) => canJoin(c.provider))
              .map((c) => (
                <option
                  key={c.id}
                  value={chatSeat(c.id)}
                  disabled={chatSeat(c.id) !== value && taken.includes(chatSeat(c.id))}
                >
                  {seatName(c, r.name(c.title))} ({modelName(c)})
                </option>
              ))}
          </optgroup>
        )}
      </Select>
    </span>
  );
}

export function TeamSetup({
  draft,
  onDraft,
  choices,
  connected,
  chats,
}: {
  draft: TeamDraft;
  onDraft(next: TeamDraft): void;
  choices: readonly ModelChoice[];
  connected: Record<string, boolean>;
  chats: readonly Chat[];
}) {
  const taken = [draft.lead, ...draft.builders.map((b) => b.seat)];
  const change = (i: number, part: Partial<TeamDraft['builders'][number]>) =>
    onDraft({ ...draft, builders: draft.builders.map((b, j) => (j === i ? { ...b, ...part } : b)) });
  // One more of what the last one is, unless that is a chat of mine.
  const last = draft.builders.at(-1)?.seat;
  const more = last?.startsWith('new:')
    ? last
    : draft.lead.startsWith('new:')
      ? draft.lead
      : newSeat(choices.find((c) => canJoin(c.provider) && connected[c.key] !== false)?.key ?? '');
  return (
    <section className="hivemind-section" aria-labelledby="team-who">
      <div className="hivemind-models-head">
        <h3 id="team-who">Who is on it</h3>
        <button
          type="button"
          className="secondary small"
          disabled={draft.builders.length >= MAX_BUILDERS || more === newSeat('')}
          onClick={() => onDraft({ ...draft, builders: [...draft.builders, { seat: more, role: 'builder' }] })}
          data-testid="team-add-builder"
        >
          <Icon name="plus" size={13} />
          Add someone
        </button>
      </div>
      <ul className="team-seats">
        <li>
          <span className="team-seat-role">
            <strong>Lead</strong>
          </span>
          <SeatSelect
            label="Lead"
            value={draft.lead}
            onPick={(lead) => onDraft({ ...draft, lead })}
            choices={choices}
            connected={connected}
            chats={chats}
            taken={taken}
            testId="team-lead"
          />
          <small className="muted team-seat-about">Plans, hands out the work, checks it, and talks to you.</small>
        </li>
        {draft.builders.map((b, i) => {
          const role = roleOf(b.role) ?? TEAM_ROLES[0]!;
          return (
            // A place has no name of its own: its number is what it is.
            // eslint-disable-next-line react/no-array-index-key
            <li key={i}>
              <Select
                className="team-seat-role"
                aria-label={`What ${i + 1} does`}
                value={role.id}
                onChange={(e) => change(i, { role: e.target.value })}
                data-testid={`team-role-${i + 1}`}
              >
                {TEAM_ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
                <optgroup label="For a game">
                  {GAME_ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </optgroup>
              </Select>
              <SeatSelect
                label={`Who is ${i + 1}`}
                value={b.seat}
                onPick={(seat) => change(i, { seat })}
                choices={choices}
                connected={connected}
                chats={chats}
                taken={taken}
                testId={`team-builder-${i + 1}`}
              />
              <button
                type="button"
                className="ghost icon-only"
                aria-label={`Take ${i + 1} off the team`}
                title="Take off"
                disabled={draft.builders.length === 1}
                onClick={() => onDraft({ ...draft, builders: draft.builders.filter((_, j) => j !== i) })}
                data-testid={`team-remove-${i + 1}`}
              >
                <Icon name="x" size={14} />
              </button>
              <small className="muted team-seat-about">
                {role.about || 'Builds what the lead hands out, and reports back.'}
              </small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const STOPS = [50, 75, 90];

/** How the team works: my yes to the plan, ideas from others, and when it stops. */
export function TeamRules({ rules, onRules }: { rules: TeamRulesDraft; onRules(next: TeamRulesDraft): void }) {
  const toggle = (key: 'planFirst' | 'ideas', title: string, about: string, testId: string) => (
    <label className="team-ideas">
      <span>
        <strong>{title}</strong>
        <small className="muted">{about}</small>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={rules[key]}
        onChange={(e) => onRules({ ...rules, [key]: e.target.checked })}
        data-testid={testId}
      />
    </label>
  );
  return (
    <section className="hivemind-section" aria-labelledby="team-how">
      <h3 id="team-how">How they work</h3>
      <div className="team-rules">
        {toggle(
          'planFirst',
          'Show me the plan first',
          'The lead writes the list of tasks. No builder starts until you press Start building.',
          'team-plan-first',
        )}
        {toggle(
          'ideas',
          'The lead may ask other AIs for ideas',
          'In short huddles that end by themselves, up to 5 a day. Off: it asks you each time.',
          'team-ideas',
        )}
        <label className="team-ideas">
          <span>
            <strong>Stop and ask me</strong>
            <small className="muted">
              When a weekly plan the team uses gets this full. What is running still finishes.
            </small>
          </span>
          <Select
            value={rules.stopAt ?? ''}
            onChange={(e) => onRules({ ...rules, stopAt: Number(e.target.value) || null })}
            data-testid="team-stop-at"
          >
            <option value="">Never</option>
            {STOPS.map((n) => (
              <option key={n} value={n}>
                At {n}%
              </option>
            ))}
          </Select>
        </label>
      </div>
    </section>
  );
}
