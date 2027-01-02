import { useEffect, useState } from 'react';
import { quietWords } from '../../electron/shared/activity-words';
import type { RunningTurn } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Button } from '../ui';
import { Icon } from './Icon';
import './quiet.css';

// A chat whose AI gives no sign of life any more (electron/chat/silence.ts): "Nothing new for 25 min" in place of
// working, and the way out of it. The page counts the minutes itself: main only says since when.

/** Turns that fell silent, by chat: since when. */
export const quietChats = (turns: readonly RunningTurn[]): Map<number, number> =>
  new Map(turns.flatMap((t) => (t.activity.kind === 'quiet' ? [[t.chatId, t.activity.since] as const] : [])));

/** The time, again every half a minute while something silent shows. */
function useMinutes(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function QuietFor({ since }: { since: number }) {
  // A new one begins with its own time, not with the last half minute's.
  return <>{quietWords(since, Math.max(useMinutes(), since))}</>;
}

/** The mark in lists: a shape of its own, with the words for who points at it or listens. `time`: shows how long, too. */
export function QuietGlyph({ since, testId, time }: { since: number; testId?: string; time?: boolean }) {
  const words = quietWords(since, Math.max(useMinutes(), since));
  return (
    <span className="chat-state-glyph is-quiet" title={words} data-testid={testId}>
      <Icon name="alert" size={13} />
      {time && (
        <span className="quiet-time" aria-hidden="true">
          {words.replace('Nothing new for ', '')}
        </span>
      )}
      <span className="visually-hidden">{words}</span>
    </span>
  );
}

/** What can be done: both of them, or only the second for a turn the AI began by itself. */
export function QuietActs({
  chatId,
  again,
  onError,
}: {
  chatId: number;
  /** Its message can go once more. Not for a turn the AI began by itself. */
  again: boolean;
  onError(message: string): void;
}) {
  const [doing, setDoing] = useState<'again' | 'stop' | null>(null);
  const act = (what: 'again' | 'stop') => {
    setDoing(what);
    unwrap(api.chats.silent({ chatId, again: what === 'again' }))
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
      .finally(() => setDoing(null));
  };
  return (
    <div className="quiet-acts">
      {again && (
        <Button kind="main" size="sm" disabled={doing !== null} onClick={() => act('again')} testId="quiet-again">
          {doing === 'again' ? 'Sending again' : 'Stop and send again'}
        </Button>
      )}
      <Button size="sm" disabled={doing !== null} onClick={() => act('stop')} testId="quiet-stop">
        {doing === 'stop' ? 'Stopping' : 'Stop it'}
      </Button>
    </div>
  );
}

/** Says it in the chat and under Needs you, with what can be done. */
export function QuietCard({
  chatId,
  since,
  again,
  name,
  onError,
}: Parameters<typeof QuietActs>[0] & {
  since: number;
  /** Who it is, as the chat names it. */
  name: string;
}) {
  return (
    <div className="quiet-card" data-testid={`quiet-${chatId}`}>
      <Icon name="alert" size={18} />
      <div className="quiet-text">
        <strong data-testid="quiet-since">
          <QuietFor since={since} />
        </strong>
        {/* Said once: not again with every minute. */}
        <span role="status">
          {name} gives no sign any more, so it may hang. What it did so far stays
          {again ? ', whichever you choose.' : '.'}
        </span>
      </div>
      <QuietActs chatId={chatId} again={again} onError={onError} />
    </div>
  );
}
