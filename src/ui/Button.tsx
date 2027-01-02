import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import './Button.css';

export type ButtonKind = 'main' | 'plain' | 'quiet' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** main (brand fill), plain (bordered raised), quiet (text-only), danger (destructive). */
  kind?: ButtonKind;
  /** sm (34px), md (40px), lg (48px). */
  size?: ButtonSize;
  icon?: IconName;
  trailingIcon?: IconName;
  fullWidth?: boolean;
  testId?: string;
  children?: ReactNode;
}

/** Standard 2.0 button in three sizes (34 / 40 / 48 px) and four kinds (main, plain, quiet, danger). */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    kind = 'plain',
    size = 'md',
    icon,
    trailingIcon,
    fullWidth = false,
    type = 'button',
    className,
    testId,
    children,
    ...rest
  },
  ref,
) {
  const iconSize = size === 'lg' ? 18 : size === 'sm' ? 15 : 16;
  const cls = ['ui-btn', `kind-${kind}`, `size-${size}`, fullWidth ? 'is-full' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <button ref={ref} type={type} className={cls} data-testid={testId} {...rest}>
      {icon && <Icon name={icon} size={iconSize} />}
      {children}
      {trailingIcon && <Icon name={trailingIcon} size={iconSize} />}
    </button>
  );
});
