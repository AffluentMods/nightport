// "Keep these changes?": a Git commit, said so, with a note I can change. The note starts as what the AI already
// wrote about its work; asking Claude for one is a press of its own.
import { useId, useState } from 'react';
import type { Chat, GitCommit } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { Button, Dialog, Field, Notice, TextInput } from '../../ui';
import { useDraft } from '../useDraft';
import './changes.css';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function KeepDialog({
  chat,
  projectName,
  paths,
  names,
  suggested,
  onClose,
  onKept,
}: {
  chat: Chat;
  projectName?: string | undefined;
  /** Only these files; null for everything that changed. */
  paths: string[] | null;
  /** What they are called, for me to see. */
  names: string[];
  /** A note from what the AI already wrote, or nothing. */
  suggested: string;
  onClose(): void;
  onKept(commit: GitCommit): void;
}) {
  const rec = useRedactor();
  // The same draft as the commit message for people who know Git: what I wrote there is here too.
  const [draft, setDraft] = useDraft(`nightport:draft:commit:${chat.id}`);
  const [edited, setEdited] = useState(Boolean(draft.trim()));
  const note = edited ? draft : suggested;
  const [working, setWorking] = useState<'keep' | 'draft' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const set = (text: string) => {
    setEdited(true);
    setDraft(text);
  };
  const act = async (what: 'keep' | 'draft', fn: () => Promise<void>) => {
    setWorking(what);
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setWorking(null);
    }
  };
  const keep = () => {
    if (!note.trim() || working) return;
    void act('keep', async () => {
      const commit = await unwrap(
        api.git.commit({ chatId: chat.id, message: note.trim(), all: paths === null, ...(paths ? { paths } : {}) }),
      );
      setDraft('');
      onKept(commit);
    });
  };
  const into = projectName ? rec.name(projectName) : 'this project';
  return (
    <Dialog
      title={names.length === 1 ? `Keep ${rec.path(names[0]!, true)}?` : 'Keep these changes?'}
      subtitle={
        chat.worktreePath
          ? "They become part of this chat's own copy, with a note so you can find them later."
          : `They become part of ${into}, with a note so you can find them later.`
      }
      onClose={onClose}
      testId="keep-dialog"
      footer={
        <>
          <Button data-cancel onClick={onClose}>
            Not yet
          </Button>
          <Button kind="main" disabled={!note.trim() || working !== null} onClick={keep} testId="keep-go">
            {working === 'keep' ? 'Keeping...' : 'Keep changes'}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          keep();
        }}
      >
        <Field label="What changed, in a few words" htmlFor={id}>
          <TextInput
            id={id}
            value={note}
            maxLength={10_000}
            autoFocus
            onChange={(e) => set(e.target.value)}
            testId="keep-note"
          />
        </Field>
      </form>
      <Button
        kind="quiet"
        size="sm"
        disabled={working !== null}
        title="Claude reads the changes and writes the note. It uses a little of your plan."
        onClick={() => void act('draft', async () => set(await unwrap(api.git.draftMessage({ chatId: chat.id }))))}
        testId="keep-draft"
      >
        {working === 'draft' ? 'Claude is writing...' : 'Let Claude write it'}
      </Button>
      <p className="change-small">This is a Git commit, on this computer. Nothing goes online.</p>
      {problem && <Notice tone="danger" message={problem} testId="keep-problem" />}
    </Dialog>
  );
}
