import type { Chat } from '../../../electron/shared/types';
import { useModelName } from '../../components/ChatMark';
import type { ModelChoice } from '../../modelChoices';
import { useRedactor } from '../../recording';
import { canJoin, chatSeat, newSeat, type SeatKey } from '../../teams';
import { Select } from '../../ui';

/** A chat by its title, and its job when the title doesn't say it. */
const seatName = (c: Chat, title: string) => {
  const job = c.teamRoleName?.trim();
  return job && !title.toLowerCase().includes(job.toLowerCase()) ? `${title}, ${job}` : title;
};

/** One place on a team: a new chat on one of my AIs, or a chat I already have. */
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
  const rec = useRedactor();
  const modelName = useModelName();
  const here = chats.filter((c) => canJoin(c.provider));
  return (
    <Select id={id} aria-label={label} value={value} onChange={(e) => onPick(e.target.value)} data-testid={testId}>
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
      {here.length > 0 && (
        <optgroup label="Chats already here">
          {here.map((c) => (
            <option
              key={c.id}
              value={chatSeat(c.id)}
              disabled={chatSeat(c.id) !== value && taken.includes(chatSeat(c.id))}
            >
              {seatName(c, rec.name(c.title))} ({modelName(c)})
            </option>
          ))}
        </optgroup>
      )}
    </Select>
  );
}
