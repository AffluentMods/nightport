// Setting up a team in the New Hivemind dialog: who leads, who builds (new chats, or ones that are here
// already), and what it should build. The dialog keeps the draft and creates it.
import type { Chat } from '../../electron/shared/types';
import type { ModelChoice } from '../modelChoices';
import { useRedactor } from '../recording';
import { MAX_BUILDERS, canJoin, chatSeat, newSeat, type SeatKey } from '../teams';
import { Icon, MODEL_NAMES, ModelIcon } from './Icon';
import './team.css';

export interface TeamDraft {
  lead: SeatKey;
  builders: SeatKey[];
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
      <select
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
                  {seatName(c, r.name(c.title))} ({MODEL_NAMES[c.provider]})
                </option>
              ))}
          </optgroup>
        )}
      </select>
    </span>
  );
}

export function TeamSetup({
  draft,
  onDraft,
  goal,
  onGoal,
  ideas,
  onIdeas,
  choices,
  connected,
  chats,
}: {
  draft: TeamDraft;
  onDraft(next: TeamDraft): void;
  goal: string;
  onGoal(text: string): void;
  ideas: boolean;
  onIdeas(on: boolean): void;
  choices: readonly ModelChoice[];
  connected: Record<string, boolean>;
  chats: readonly Chat[];
}) {
  const taken = [draft.lead, ...draft.builders];
  const set = (i: number, key: SeatKey) =>
    onDraft({ ...draft, builders: draft.builders.map((b, j) => (j === i ? key : b)) });
  // One more of what the last one is, unless that is a chat of mine.
  const last = draft.builders.at(-1);
  const more = last?.startsWith('new:')
    ? last
    : draft.lead.startsWith('new:')
      ? draft.lead
      : newSeat(choices.find((c) => canJoin(c.provider) && connected[c.key] !== false)?.key ?? '');
  return (
    <>
      <div className="hivemind-section">
        <label htmlFor="team-goal" className="hivemind-label">
          What should it build? (optional)
        </label>
        <textarea
          id="team-goal"
          rows={3}
          value={goal}
          onChange={(e) => onGoal(e.target.value)}
          placeholder="Goes to the lead as your first message. You can also write to it later."
          maxLength={20000}
          data-testid="team-goal"
        />
      </div>

      <div className="hivemind-section">
        <label htmlFor="team-lead" className="hivemind-label">
          Lead
        </label>
        <SeatSelect
          id="team-lead"
          value={draft.lead}
          onPick={(lead) => onDraft({ ...draft, lead })}
          choices={choices}
          connected={connected}
          chats={chats}
          taken={taken}
          testId="team-lead"
        />
        <span className="field-hint">Keeps the plan, hands out the work and checks what comes back.</span>
      </div>

      <div className="hivemind-section" role="group" aria-labelledby="team-builders-label">
        <div className="hivemind-models-head">
          <span className="hivemind-label" id="team-builders-label">
            Builders ({draft.builders.length})
          </span>
          <button
            type="button"
            className="ghost small"
            disabled={draft.builders.length >= MAX_BUILDERS || more === newSeat('')}
            onClick={() => onDraft({ ...draft, builders: [...draft.builders, more] })}
            data-testid="team-add-builder"
          >
            <Icon name="plus" size={13} />
            Add a builder
          </button>
        </div>
        <ul className="team-seats">
          {draft.builders.map((b, i) => (
            // A place has no name of its own: its number is what it is.
            // eslint-disable-next-line react/no-array-index-key
            <li key={i}>
              <SeatSelect
                label={`Builder ${i + 1}`}
                value={b}
                onPick={(key) => set(i, key)}
                choices={choices}
                connected={connected}
                chats={chats}
                taken={taken}
                testId={`team-builder-${i + 1}`}
              />
              <button
                type="button"
                className="ghost icon-only"
                aria-label={`Remove builder ${i + 1}`}
                title="Remove"
                disabled={draft.builders.length === 1}
                onClick={() => onDraft({ ...draft, builders: draft.builders.filter((_, j) => j !== i) })}
                data-testid={`team-remove-${i + 1}`}
              >
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
        <span className="field-hint">
          They work in the project's own folder at the same time, each on its own task and files.
        </span>
      </div>

      <label className="team-ideas">
        <span>
          <strong>The lead may ask other AIs for ideas</strong>
          <small className="muted">
            In short huddles that end by themselves, up to 5 a day. Turn it off to be asked each time.
          </small>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={ideas}
          onChange={(e) => onIdeas(e.target.checked)}
          data-testid="team-ideas"
        />
      </label>
    </>
  );
}
