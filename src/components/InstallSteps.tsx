// How to get an AI's own program onto this computer, for somebody who has never done that: three steps, with the
// maker's one line to copy. Shown where a sign-in stops because the program isn't there (first start and Settings).
import { useEffect, useState } from 'react';
import { installLine, type SignInAi } from '../../electron/shared/sign-in';
import { systemFrom } from '../../electron/shared/system-words';
import { isRemote } from '../remote/bridge';
import { Button } from '../ui/Button';
import './InstallSteps.css';

export function InstallSteps({ ai, update = false }: { ai: SignInAi; update?: boolean }) {
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), 3000);
    return () => clearTimeout(t);
  }, [said]);
  // A phone's browser doesn't know the computer's system; an update depends on how it was installed.
  if (isRemote || update) return null;
  const system = systemFrom(navigator.platform);
  const line = installLine(ai, system);
  return (
    <ol className="install-steps" data-testid="install-steps">
      <li>
        {system === 'windows' ? (
          <>
            Open the Start menu, type <strong>PowerShell</strong> and press Enter.
          </>
        ) : (
          <>
            Open the app called <strong>Terminal</strong>.
          </>
        )}
      </li>
      <li>
        Copy this line, paste it there and press Enter.
        <div className="install-line">
          <code data-testid="install-line">{line}</code>
          <Button
            size="sm"
            onClick={() =>
              void navigator.clipboard.writeText(line).then(
                () => setSaid('Copied'),
                () => setSaid('Select it by hand'),
              )
            }
            testId="install-copy"
          >
            <span role="status">{said ?? 'Copy'}</span>
          </Button>
        </div>
      </li>
      <li>When it says it is done, come back here and check again. You don't have to restart Nightport.</li>
    </ol>
  );
}
