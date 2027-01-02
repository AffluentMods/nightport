import type { ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Button } from './Button';
import { StateMark } from './StateMark';
import './PageState.css';

export interface EmptyStateProps {
  icon?: IconName;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  testId?: string;
}

/** Shown when a page or list has nothing in it yet. */
export function EmptyState({ icon, title, body, action, testId }: EmptyStateProps) {
  return (
    <div className="ui-page-state" data-testid={testId ?? 'ui-empty-state'}>
      <div className="ui-page-state-head">
        {icon && (
          <span className="ui-page-state-icon" aria-hidden="true">
            <Icon name={icon} size={18} />
          </span>
        )}
        <h2 className="ui-page-state-title">{title}</h2>
      </div>
      {body && <p className="ui-page-state-body">{body}</p>}
      {action && <div className="ui-page-state-actions">{action}</div>}
    </div>
  );
}

export interface LoadingStateProps {
  title?: ReactNode;
  body?: ReactNode;
  testId?: string;
}

/** Shown while a page is loading its data, using a still state mark (no jarring spinner in page shells). */
export function LoadingState({ title = 'Loading', body, testId }: LoadingStateProps) {
  return (
    <div className="ui-page-state" role="status" aria-busy="true" data-testid={testId ?? 'ui-loading-state'}>
      <div className="ui-page-state-head">
        <StateMark state="working" label={typeof title === 'string' ? title : 'Loading'} />
      </div>
      {body && <p className="ui-page-state-body">{body}</p>}
    </div>
  );
}

export interface FailedStateProps {
  title?: ReactNode;
  body: ReactNode;
  onRetry?(): void;
  retryLabel?: string;
  extra?: ReactNode;
  testId?: string;
}

/** Shown when a page could not load, with one clear cause and a Try again button. */
export function FailedState({
  title = 'Could not load this page',
  body,
  onRetry,
  retryLabel = 'Try again',
  extra,
  testId,
}: FailedStateProps) {
  return (
    <div className="ui-page-state is-failed" role="alert" data-testid={testId ?? 'ui-failed-state'}>
      <div className="ui-page-state-head">
        <span className="ui-page-state-icon" aria-hidden="true">
          <Icon name="alert" size={18} />
        </span>
        <h2 className="ui-page-state-title">{title}</h2>
      </div>
      <p className="ui-page-state-body">{body}</p>
      {(onRetry || extra) && (
        <div className="ui-page-state-actions">
          {onRetry && (
            <Button kind="plain" size="sm" onClick={onRetry}>
              {retryLabel}
            </Button>
          )}
          {extra}
        </div>
      )}
    </div>
  );
}
