import { useEffect, useRef, useState } from 'react';
import { Button } from '../../ui';

/** Copies a text, and says so for a moment. */
export function CopyText({
  text,
  what,
  size = 'sm',
  testId,
}: {
  text: string;
  /** For the button's name: "Copy the answer". */
  what: string;
  size?: 'sm' | 'md';
  testId?: string;
}) {
  const [done, setDone] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <Button
      kind="quiet"
      size={size}
      icon={done ? 'check' : 'copy'}
      aria-label={done ? 'Copied' : `Copy ${what}`}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setDone(false), 1500);
        })
      }
      testId={testId}
    >
      {done ? 'Copied' : 'Copy'}
    </Button>
  );
}
