import type { ReactNode } from 'react';
import { Button } from './Button';
import './Page.css';

export interface PageProps {
  /** Main heading at the top of the page. */
  title: ReactNode;
  /** One plain sentence under the title explaining what this page is for. */
  subtitle?: ReactNode;
  /** Optional buttons at the top right of the page header. */
  actions?: ReactNode;
  /** Optional back navigation link shown above the title. */
  back?: { label: string; onClick(): void; testId?: string };
  /** 1080px column instead of the default 860px reading column. */
  wide?: boolean;
  className?: string;
  testId?: string;
  children?: ReactNode;
}

/** Standard 2.0 page layout: scrollable canvas with an 860px (or 1080px) column, title and one sentence. */
export function Page({ title, subtitle, actions, back, wide = false, className, testId, children }: PageProps) {
  return (
    <div className="ui-page-scroll" data-testid={testId}>
      <div className={`ui-page${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}>
        {back && (
          <Button
            kind="quiet"
            size="sm"
            icon="chevronLeft"
            className="ui-page-back"
            onClick={back.onClick}
            testId={back.testId}
          >
            {back.label}
          </Button>
        )}
        <header className="ui-page-head">
          <div className="ui-page-head-text">
            <h1 className="ui-page-title" tabIndex={-1}>
              {title}
            </h1>
            {subtitle && <p className="ui-page-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="ui-page-actions">{actions}</div>}
        </header>
        <div className="ui-page-body">{children}</div>
      </div>
    </div>
  );
}
