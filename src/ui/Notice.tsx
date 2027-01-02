import type { ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Button } from './Button';
import './Notice.css';

export type NoticeTone = 'info' | 'ok' | 'warn' | 'danger';

const DEFAULT_ICON: Record<NoticeTone, IconName> = {
  info: 'info',
  ok: 'check',
  warn: 'alert',
  danger: 'alert',
};

export interface NoticeProps {
  message: ReactNode;
  tone?: NoticeTone;
  icon?: IconName;
  /** Optional Undo handler: renders an accessible Undo button. */
  onUndo?(): void;
  undoLabel?: string;
  /** Optional dismiss handler: renders an X button. */
  onDismiss?(): void;
  /** Inline banner (default) or floating bottom toast. */
  floating?: boolean;
  className?: string;
  testId?: string;
}

/** Accessible status/alert notice with optional Undo and Dismiss controls. */
export function Notice({
  message,
  tone = 'info',
  icon,
  onUndo,
  undoLabel = 'Undo',
  onDismiss,
  floating = false,
  className,
  testId,
}: NoticeProps) {
  const isAlert = tone === 'danger' || tone === 'warn';
  return (
    <div
      className={`ui-notice tone-${tone}${floating ? ' is-floating' : ''}${className ? ` ${className}` : ''}`}
      role={isAlert ? 'alert' : 'status'}
      aria-live={isAlert ? 'assertive' : 'polite'}
      data-testid={testId ?? 'ui-notice'}
    >
      <Icon name={icon ?? DEFAULT_ICON[tone]} size={16} className="ui-notice-icon" />
      <span className="ui-notice-text">{message}</span>
      {(onUndo || onDismiss) && (
        <span className="ui-notice-actions">
          {onUndo && (
            <Button kind="quiet" size="sm" icon="undo" onClick={onUndo} testId="ui-notice-undo">
              {undoLabel}
            </Button>
          )}
          {onDismiss && (
            <Button
              kind="quiet"
              size="sm"
              icon="x"
              aria-label="Dismiss"
              onClick={onDismiss}
              testId="ui-notice-dismiss"
            />
          )}
        </span>
      )}
    </div>
  );
}
