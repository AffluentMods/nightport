import type { ReactNode } from 'react';

/** A page's name, and one line on it. */
export function Head({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="sp-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions}
    </header>
  );
}
