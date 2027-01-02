import { useEffect, useState } from 'react';
import type { PermissionRequest, UndoVerdict } from '../../../electron/shared/types';
import { unwrap } from '../../api';
import { undoCalls } from '../changes/undoCalls';
import { undoWords } from './words';

/**
 * "Can it be undone?", answered by the saved copies themselves. Its line is there from the start, so the buttons under
 * it never move. Where nobody can ask the store (a phone, a chat on another PC), it promises nothing.
 */
export function UndoLine({ chatId, request }: { chatId: number; request: PermissionRequest }) {
  const [verdict, setVerdict] = useState<UndoVerdict | 'unsure' | null>(null);
  useEffect(() => {
    let live = true;
    const calls = undoCalls();
    if (!calls) setVerdict('unsure');
    else
      unwrap(calls.canUndo({ chatId, requestId: request.requestId }))
        .then((v) => live && setVerdict(v))
        .catch(() => live && setVerdict('unsure'));
    return () => {
      live = false;
    };
  }, [chatId, request.requestId]);
  // Nothing to undo in a step that only reads.
  if (!undoWords('yes', request)) return null;
  const words =
    verdict === null
      ? { short: '', more: 'Looking for a copy...' }
      : verdict === 'unsure'
        ? { short: "Don't count on it.", more: "Nightport can't tell from here." }
        : undoWords(verdict, request)!;
  return (
    <p className="permission-fact" data-testid="permission-can-undo" data-verdict={verdict ?? ''}>
      Can it be undone? {words.short && <strong>{words.short}</strong>} {words.more}
    </p>
  );
}
