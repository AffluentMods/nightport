import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import './Field.css';

export interface FieldProps {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
  testId?: string;
  children?: ReactNode;
}

/** Labeled form field wrapper with optional hint and error message. */
export function Field({ label, htmlFor, hint, error, className, testId, children }: FieldProps) {
  const autoId = useId();
  const target = htmlFor ?? autoId;
  return (
    <div className={`ui-field${error ? ' has-error' : ''}${className ? ` ${className}` : ''}`} data-testid={testId}>
      <label className="ui-field-label" htmlFor={target}>
        {label}
      </label>
      {children}
      {error ? (
        <span className="ui-field-error" role="alert">
          {error}
        </span>
      ) : (
        hint && <span className="ui-field-hint">{hint}</span>
      )}
    </div>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  testId?: string;
}

/** Standard 44px single-line text input on theme tokens with 3:1 control border. */
export function TextInput({ className, testId, ...rest }: TextInputProps) {
  return <input className={`ui-field-input${className ? ` ${className}` : ''}`} data-testid={testId} {...rest} />;
}

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  testId?: string;
}

/** Standard multi-line text input on theme tokens with 3:1 control border. */
export function TextArea({ className, testId, ...rest }: TextAreaProps) {
  return <textarea className={`ui-field-textarea${className ? ` ${className}` : ''}`} data-testid={testId} {...rest} />;
}
