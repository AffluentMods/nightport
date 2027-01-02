import type { ReactNode } from 'react';
import { Icon } from '../components/Icon';
import './Fold.css';

export interface FoldProps {
  summary: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  testId?: string;
  children?: ReactNode;
}

/** Progressive disclosure fold using native <details>/<summary> with accessible 34px hit target. */
export function Fold({ summary, defaultOpen = false, className, testId, children }: FoldProps) {
  return (
    <details className={`ui-fold${className ? ` ${className}` : ''}`} open={defaultOpen} data-testid={testId}>
      <summary className="ui-fold-summary">
        <Icon name="chevronRight" size={14} className="ui-fold-chevron" />
        <span>{summary}</span>
      </summary>
      <div className="ui-fold-body">{children}</div>
    </details>
  );
}
