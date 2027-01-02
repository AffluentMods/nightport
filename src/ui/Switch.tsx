import './Switch.css';

export interface SwitchProps {
  checked: boolean;
  onChange(next: boolean): void;
  /** Accessible name for screen readers (required when no external label points to `id`). */
  label: string;
  id?: string;
  disabled?: boolean;
  testId?: string;
}

/** Accessible 2.0 on/off switch with 42x24 pill visual and generous hit target. */
export function Switch({ checked, onChange, label, id, disabled = false, testId }: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      className="ui-switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      data-testid={testId}
    />
  );
}
