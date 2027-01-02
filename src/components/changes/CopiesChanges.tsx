// "What changed" in a folder without Git: what the last answer changed, with the old and the new lines, all from the
// saved copies.
import { useEffect, useMemo, useState } from 'react';
import type { AnswerFile, FileDiff, HistoryItem } from '../../../electron/shared/types';
import { unwrap } from '../../api';
import { baseName, changeSentences } from '../../changeWords';
import { unifiedDiff } from '../../diff';
import { useRedactor } from '../../recording';
import { Button, Card, Tag } from '../../ui';
import { DiffView } from '../DiffView';
import { type AnswerCopies, answerNotes } from './answerCopies';
import { undoCalls, whyNotKept } from './undoCalls';

const KIND = { made: 'New', changed: 'Changed', deleted: 'Deleted' } as const;
const TONE = { made: 'ok', changed: 'neutral', deleted: 'danger' } as const;
const SAYS = { made: 'A new file.', changed: 'Changed.', deleted: 'This file was deleted.' } as const;
const MOST = 30;

/** The lines of a file, or why there are none to show. */
type Seen = { diff: FileDiff } | { words: string };

export function CopiesChanges({
  chatId,
  copies,
  items,
  wide,
  busy,
  onUndo,
}: {
  chatId: number;
  copies: AnswerCopies;
  items: readonly HistoryItem[];
  wide: boolean;
  busy: boolean;
  onUndo(): void;
}) {
  const rec = useRedactor();
  const { files, messageId } = copies;
  const [selected, setSelected] = useState<string | null>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [all, setAll] = useState(false);
  const sentences = useMemo(
    () =>
      changeSentences(
        items,
        files.map((f) => f.name),
      ),
    [items, files],
  );
  // Read again with the list: the answer may have gone on.
  useEffect(() => {
    const f = files.find((x) => x.file === selected);
    const calls = undoCalls();
    if (!f || !calls) return;
    let here = true;
    unwrap(calls.lines({ chatId, messageId, file: f.file })).then(
      (l) => {
        if (!here) return;
        if (l.why && l.why !== 'binary' && l.why !== 'size')
          return setSeen({ words: `There is no copy to compare, because ${whyNotKept(l.why)}.` });
        const diff = l.why ? '' : unifiedDiff(l.was, l.now);
        if (!l.why && !diff)
          return setSeen({ words: l.was && l.now ? 'Only how its lines end changed.' : 'The file is empty.' });
        setSeen({
          diff: {
            path: f.name,
            diff,
            binary: l.why === 'binary',
            tooLarge: l.why === 'size',
            untracked: f.kind === 'made',
          },
        });
      },
      (e: unknown) => here && setSeen({ words: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      here = false;
    };
  }, [chatId, messageId, files, selected]);

  const card = (f: AnswerFile) => {
    const open = selected === f.file;
    const name = rec.path(f.name, true);
    const folder = f.name.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
    return (
      <li key={f.file} className="change-card" data-testid={`change-${f.name}`}>
        <Card padded>
          <div className="change-name">
            <strong>{rec.path(baseName(f.name), true)}</strong>
            <Tag tone={TONE[f.kind]}>{KIND[f.kind]}</Tag>
            {folder && <span className="change-folder">in {rec.path(folder, true)}</span>}
          </div>
          <p className="change-says">{rec.text(sentences.get(f.name) ?? SAYS[f.kind])}</p>
          <div className="change-actions">
            <Button
              kind="quiet"
              size="sm"
              aria-expanded={open}
              aria-label={`${open ? 'Hide' : 'Show'} the code of ${name}`}
              onClick={() => {
                setSeen(null);
                setSelected(open ? null : f.file);
              }}
              testId={`change-code-${f.name}`}
            >
              {open ? 'Hide the code' : 'Show the code'}
            </Button>
          </div>
          {open &&
            seen &&
            (rec.on ? (
              <p className="change-small" data-testid="diff-recording-hidden">
                The code is hidden while Recording mode is on.
              </p>
            ) : 'words' in seen ? (
              <p className="change-small">{seen.words}</p>
            ) : (
              <DiffView diff={seen.diff} wide={wide} />
            ))}
        </Card>
      </li>
    );
  };

  const whileBusy = busy ? 'Wait until the chat has finished its turn' : undefined;
  return (
    <>
      <p className="change-overall">What the last answer changed, from Nightport&apos;s saved copies.</p>
      <ul className="change-cards" data-testid="change-cards">
        {(all ? files : files.slice(0, MOST)).map(card)}
      </ul>
      {!all && files.length > MOST && (
        <Button onClick={() => setAll(true)} testId="changes-all">
          Show the other {files.length - MOST} files
        </Button>
      )}
      {answerNotes(
        files,
        (n) => rec.path(n, true),
        (n) => rec.name(n),
      ).map((words) => (
        <p key={words} className="change-small">
          {words}
        </p>
      ))}
      <div className="change-main">
        <Button
          kind="main"
          icon="check"
          fullWidth
          disabled={busy}
          title={whileBusy}
          onClick={copies.keep}
          testId="keep-changes"
        >
          Keep changes
        </Button>
        {copies.canUndo && (
          <Button icon="undo" fullWidth disabled={busy} title={whileBusy} onClick={onUndo} testId="undo-changes">
            Undo changes
          </Button>
        )}
      </div>
    </>
  );
}
