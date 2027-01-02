import type { HTMLAttributes, ReactNode } from 'react';
import './Card.css';

export type CardTone = 'default' | 'ok' | 'warn' | 'danger' | 'brand';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
  tone?: CardTone;
  testId?: string;
  children?: ReactNode;
}

/** Raised container surface on theme tokens. Holds rows (unpadded) or content blocks (padded). */
export function Card({ padded = false, tone = 'default', className, testId, children, ...rest }: CardProps) {
  const cls = ['ui-card', padded ? 'is-padded' : '', tone !== 'default' ? `tone-${tone}` : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls} data-testid={testId} {...rest}>
      {children}
    </div>
  );
}
