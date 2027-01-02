// Something an AI wants to remember: what it is, who says so, and my yes or no. The same answers as on the page of the
// notes (NotesPane.tsx).
import { useState } from 'react';
import { PROVIDER_NAMES, type NoteItem } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { Button, Card } from '../../ui';

export function NoteCard({
  n,
  ago,
  onDecided,
  onError,
}: {
  n: NoteItem;
  /** "3 minutes ago" */
  ago: string;
  onDecided(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const [busy, setBusy] = useState(false);
  const decide = (approve: boolean, everyProject = false) => {
    setBusy(true);
    void unwrap(api.notes.decide({ id: n.id, approve, ...(everyProject ? { everyProject } : {}) }))
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        setBusy(false);
        onDecided();
      });
  };
  const who = (PROVIDER_NAMES as Record<string, string>)[n.source] ?? 'An AI';
  const project = n.projectName ? r.name(n.projectName) : null;
  return (
    <>
      <div className="needs-from">
        <span>
          {project ?? 'Every project'}
          {n.chatTitle ? `, ${r.name(n.chatTitle)}` : ''}, {ago}
        </span>
      </div>
      <Card padded>
        <strong className="needs-what">{who} wants to remember this</strong>
        <p className="needs-note-text">{r.text(n.text)}</p>
        <p className="needs-say">New chats start with it once you say yes. You can have it forgotten later.</p>
        <div className="needs-note-actions">
          <Button kind="main" disabled={busy} onClick={() => decide(true)} testId={`needs-note-yes-${n.id}`}>
            Remember for {project ?? 'every project'}
          </Button>
          {project && (
            <Button disabled={busy} onClick={() => decide(true, true)} testId={`needs-note-all-${n.id}`}>
              For every project
            </Button>
          )}
          <Button kind="quiet" disabled={busy} onClick={() => decide(false)} testId={`needs-note-no-${n.id}`}>
            Don&apos;t remember
          </Button>
        </div>
      </Card>
    </>
  );
}
