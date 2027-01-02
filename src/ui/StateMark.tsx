import type { ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import './StateMark.css';

export type WorkState = 'waiting' | 'failed' | 'working' | 'silent' | 'finished';

const STATE_META: Record<WorkState, { icon: IconName | null; word: string }> = {
  waiting: { icon: 'clock', word: 'Waiting' },
  failed: { icon: 'x', word: 'Failed' },
  working: { icon: null, word: 'Working' },
  silent: { icon: 'alert', word: 'Nothing new' },
  finished: { icon: 'check', word: 'Finished' },
};

export interface StateMarkProps {
  state: WorkState;
  /** Override the default plain word (for example "Needs you" or "2 working"). */
  label?: string;
  /** Hide the pill background when placed inline next to list text. */
  compact?: boolean;
  /** Hide the visible word when space is tight; screen readers still read it. */
  glyphOnly?: boolean;
  className?: string;
  testId?: string;
}

/**
 * Still state indicator for lists, rows and the sidebar: always a still glyph plus word
 * (or screen-reader name when `glyphOnly`), never animated.
 */
export function StateMark({ state, label, compact = false, glyphOnly = false, className, testId }: StateMarkProps) {
  const meta = STATE_META[state];
  const word = label ?? meta.word;
  return (
    <span
      className={`ui-state ui-state-${state}${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      data-testid={testId}
    >
      {meta.icon ? <Icon name={meta.icon} size={13} /> : <span className="ui-state-ring" aria-hidden="true" />}
      <span className={glyphOnly ? 'visually-hidden' : undefined}>{word}</span>
    </span>
  );
}

export type TagTone = 'neutral' | 'ok' | 'warn' | 'danger' | 'brand';

export interface TagProps {
  tone?: TagTone;
  icon?: IconName;
  className?: string;
  testId?: string;
  children?: ReactNode;
}

/** Compact rounded pill for counts, statuses and short labels. */
export function Tag({ tone = 'neutral', icon, className, testId, children }: TagProps) {
  return (
    <span className={`ui-tag tone-${tone}${className ? ` ${className}` : ''}`} data-testid={testId}>
      {icon && <Icon name={icon} size={13} />}
      {children}
    </span>
  );
}
