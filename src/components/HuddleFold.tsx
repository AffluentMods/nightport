import { useState, type ReactNode } from 'react';
import type { HistoryItem } from '../../electron/shared/types';
import { useRevealed } from '../chat/find';
import { Icon } from './Icon';

/**
 * Nightport's huddle prompts in a chat that took part: a round (or the first message), or the last
 * request after it ended (write it up, or the lead's review). Anything else is null.
 */
export function huddlePromptOf(item: HistoryItem): 'round' | 'ask' | null {
  if (item.type !== 'message' || item.author !== 'affluent') return null;
  if (item.text.startsWith('From Nightport (management) →')) return 'round';
  if (/^From Nightport \(management\): the huddle (you led )?has ended/.test(item.text)) return 'ask';
  return null;
}

/** The topic's first line, from a huddle's first message, however an older version named whose topic it is. */
export function huddleTopicOf(text: string): string {
  const m = / topic:\n"""\n([\s\S]*?)\n"""/.exec(text);
  const line = (m?.[1] ?? '').trim().split(/\r?\n/)[0] ?? '';
  return line.length > 80 ? `${line.slice(0, 77)}...` : line;
}

/** A huddle's rounds in a chat, folded into one line that opens to show them. */
export function HuddleFold({
  topic,
  rounds,
  live,
  itemKeys,
  children,
}: {
  topic: string;
  rounds: number;
  live: boolean;
  /** The items in it (messages and tool steps): it opens when Ctrl+F gets to one. */
  itemKeys: readonly string[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useRevealed(
    (key) => itemKeys.includes(key),
    () => setOpen(true),
  );
  return (
    <div className={`huddle-fold${open ? ' open' : ''}`} data-testid="huddle-fold">
      <button type="button" className="huddle-fold-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="users" size={14} />
        <span className="huddle-fold-title">Talk it over{topic ? `: ${topic}` : ''}</span>
        <span className="huddle-fold-meta">
          {live ? 'going now' : `${rounds} ${rounds === 1 ? 'round' : 'rounds'}`}
        </span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
      </button>
      {open && <div className="huddle-fold-body">{children}</div>}
    </div>
  );
}
