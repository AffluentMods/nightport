// What a new chat starts on. Chats that are already there keep their own.
import { useState } from 'react';
import type { AppInfo } from '../../../electron/shared/types';
import { askFirstWords } from '../../askFirst';
import { Button, ChoiceCard, Dialog } from '../../ui';
import { wordsOf } from '../parts';

type Mode = AppInfo['newChatMode'];

/** The same names a chat's own menu has (chat20/aiPermissions.ts). */
const CHOICES: { mode: Mode; title: string; sub: string; note?: string }[] = [
  {
    mode: 'default',
    title: 'Asks first',
    sub: 'Claude asks before each change. The others ask less: see below',
    note: 'Was: Ask first',
  },
  {
    mode: 'acceptEdits',
    title: 'Asks when it matters',
    sub: 'Claude changes files by itself and asks before commands. The others start as with Asks first',
  },
  {
    mode: 'auto',
    title: 'Auto',
    sub: 'It changes files and runs commands without asking. Undo brings files back where Nightport has a copy',
    note: 'Was: Works by itself',
  },
  {
    mode: 'plan',
    title: 'Looks only',
    sub: 'Claude and ChatGPT read and explain, and change nothing. Gemini can still write in its folder',
  },
];

export function NewChatsDialog({
  mode,
  onSave,
  onClose,
}: {
  mode: Mode;
  onSave(mode: Mode): Promise<void>;
  onClose(): void;
}) {
  const [pick, setPick] = useState(mode);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Dialog
      title="What may an AI do?"
      subtitle="New chats start like this. You can change it in each chat, and the chats you have stay as they are."
      onClose={onClose}
      testId="new-chats-dialog"
      footer={
        <>
          <Button kind="quiet" onClick={onClose} data-cancel>
            Cancel
          </Button>
          <Button
            kind="main"
            onClick={() => void onSave(pick).catch((e: unknown) => setProblem(wordsOf(e)))}
            testId="new-chats-save"
          >
            Save
          </Button>
        </>
      }
    >
      <div className="sp-stack">
        {CHOICES.map((c) => (
          <ChoiceCard
            key={c.mode}
            title={c.title}
            subtitle={c.sub}
            note={c.note}
            selected={pick === c.mode}
            onClick={() => setPick(c.mode)}
            testId={`new-chats-${c.mode}`}
          />
        ))}
        {pick === 'default' && (
          <ul className="sp-list">
            {(['claude', 'codex', 'gemini'] as const).map((id) => (
              <li key={id}>{askFirstWords(id)}</li>
            ))}
          </ul>
        )}
        {problem && (
          <p className="sp-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}
