import type { ReactNode } from 'react';

// The pieces every Settings page is built from, as ZestSSH's Settings draws them: a group is a
// small heading and a line on what it holds, over a card of rows; a row is the setting's name (and
// a line of help) on the left and its control on the right. Long controls (a text box, a list) go
// under the words instead (`stack`).

export function SettingsGroup({
  title,
  id,
  description,
  actions,
  children,
  testId,
  bare,
}: {
  title: string;
  id?: string;
  description?: ReactNode;
  /** Buttons at the heading's right end (Check again, Add). */
  actions?: ReactNode;
  children?: ReactNode;
  testId?: string;
  /** No card around the children: they bring their own (a list, a form). */
  bare?: boolean;
}) {
  return (
    <section className="set-group" data-testid={testId}>
      <div className="set-group-head">
        <div className="set-group-words">
          <h3 id={id}>{title}</h3>
          {description && <p className="set-group-desc">{description}</p>}
        </div>
        {actions && <div className="set-group-actions">{actions}</div>}
      </div>
      {children !== undefined &&
        children !== null &&
        children !== false &&
        (bare ? children : <div className="set-card">{children}</div>)}
    </section>
  );
}

export function SettingRow({
  label,
  hint,
  htmlFor,
  children,
  stack,
  id,
  testId,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** The control's id, so the name labels it. */
  htmlFor?: string;
  children?: ReactNode;
  /** The control under the words (text boxes, lists), not beside them. */
  stack?: boolean;
  id?: string;
  testId?: string;
}) {
  return (
    <div className={`set-row${stack ? ' stack' : ''}`} id={id} data-testid={testId}>
      <div className="set-row-text">
        {htmlFor ? (
          <label className="set-row-label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="set-row-label">{label}</span>
        )}
        {hint && <div className="set-row-hint">{hint}</div>}
      </div>
      {children !== undefined && children !== null && children !== false && (
        <div className="set-row-control">{children}</div>
      )}
    </div>
  );
}

/** A line inside a card that isn't a setting: a note, a warning, what happened. */
export function SettingNote({ children, testId, tone }: { children: ReactNode; testId?: string; tone?: 'bad' }) {
  return (
    <div className={`set-note${tone ? ` ${tone}` : ''}`} data-testid={testId}>
      {children}
    </div>
  );
}

/** Always on: a fixed protection, said in words and a green dot. */
export function AlwaysOn() {
  return (
    <span className="pub-status pub-status-verified">
      <span className="pub-status-dot" aria-hidden="true" />
      Always on
    </span>
  );
}
