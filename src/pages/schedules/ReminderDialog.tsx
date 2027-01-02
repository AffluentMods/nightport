// A reminder I set myself: which chat, when, and what to tell it then. It goes once.
import { useId, useState } from 'react';
import type { Chat } from '../../../electron/shared/types';
import { MAX_AHEAD_DAYS } from '../../../electron/shared/schedule-words';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { Button, Dialog, Field, Notice, Select, TextArea, TextInput } from '../../ui';
import { REMINDERS_CHANGED, localValue } from './scheduleDraft';
import '../SchedulesPage.css';

export interface ReminderDraft {
  chatId: number | null;
  at: number;
}

/** The chat it goes into and the time, as the form here and the one for a schedule have them. */
export function ReminderFields({
  chats,
  value,
  onChange,
}: {
  chats: Chat[];
  value: ReminderDraft;
  onChange(next: ReminderDraft): void;
}) {
  const id = useId();
  const rec = useRedactor();
  const now = Date.now();
  return (
    <div className="schd-pair">
      <Field label="Chat" htmlFor={`${id}-chat`}>
        <Select
          id={`${id}-chat`}
          value={value.chatId ?? ''}
          onChange={(e) => onChange({ ...value, chatId: Number(e.target.value) })}
          data-testid="reminder-chat"
        >
          {chats.map((c) => (
            <option key={c.id} value={c.id}>
              {rec.name(c.title)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="When" htmlFor={`${id}-when`}>
        <TextInput
          id={`${id}-when`}
          type="datetime-local"
          required
          value={localValue(value.at)}
          min={localValue(now)}
          max={localValue(now + MAX_AHEAD_DAYS * 86_400_000)}
          onChange={(e) => {
            const t = new Date(e.target.value).getTime();
            if (Number.isFinite(t)) onChange({ ...value, at: t });
          }}
          testId="reminder-when"
        />
      </Field>
    </div>
  );
}

/** Sets it, and tells the Schedules page to read its list again. */
export async function setReminder(chatId: number, at: number, text: string): Promise<void> {
  await unwrap(api.schedules.addReminder({ chatId, at, text }));
  window.dispatchEvent(new Event(REMINDERS_CHANGED));
}

export function ReminderDialog({ chats, onClose }: { chats: Chat[]; onClose(): void }) {
  const id = useId();
  const [draft, setDraft] = useState<ReminderDraft>(() => ({
    chatId: chats[0]?.id ?? null,
    at: Date.now() + 30 * 60_000,
  }));
  const [text, setText] = useState('');
  const [failed, setFailed] = useState('');
  const [saving, setSaving] = useState(false);
  const save = () => {
    if (draft.chatId === null || !text.trim() || saving) return;
    setSaving(true);
    setReminder(draft.chatId, draft.at, text.trim())
      .then(onClose)
      .catch((e: unknown) => {
        setFailed(e instanceof Error ? e.message : String(e));
        setSaving(false);
      });
  };
  return (
    <Dialog
      title="New reminder"
      subtitle="It goes into the chat once, as a message from you."
      onClose={onClose}
      dirty={text.trim() !== ''}
      testId="reminder-form"
      footer={
        <>
          <Button kind="quiet" onClick={onClose} data-cancel>
            Cancel
          </Button>
          <Button
            kind="main"
            disabled={!text.trim() || draft.chatId === null || saving}
            onClick={save}
            testId="reminder-save"
          >
            Set reminder
          </Button>
        </>
      }
    >
      {failed && <Notice tone="danger" message={failed} />}
      <Field label="What to tell it then" htmlFor={`${id}-text`}>
        <TextArea
          id={`${id}-text`}
          rows={2}
          maxLength={2000}
          value={text}
          placeholder="Check whether the build passed, and tell me."
          onChange={(e) => setText(e.target.value)}
          testId="reminder-text"
        />
      </Field>
      <ReminderFields chats={chats} value={draft} onChange={setDraft} />
    </Dialog>
  );
}
