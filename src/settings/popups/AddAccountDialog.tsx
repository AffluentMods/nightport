// One more AI, or one more account of an AI: which one, and a name for it. Signing in comes right after.
import { useRef, useState } from 'react';
import { SIGN_IN_AIS, SIGN_IN_NAMES, type SignInAi } from '../../../electron/shared/sign-in';
import type { ProviderAccountInfo } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { Button, ChoiceCard, Dialog, Field, ModelIcon, TextInput } from '../../ui';
import { wordsOf } from '../parts';

export function AddAccountDialog({
  accounts,
  geminiReady,
  onPicked,
  onClose,
}: {
  accounts: ProviderAccountInfo[];
  geminiReady: boolean;
  /** An account to sign in to now. */
  onPicked(ai: SignInAi, account: string | null, name?: string): void;
  onClose(): void;
}) {
  const of = (ai: SignInAi) => accounts.filter((a) => a.provider === ai);
  /** Its first account isn't signed in yet: that one first. */
  const first = (ai: SignInAi) => of(ai).find((a) => a.builtIn && a.signedIn === false);
  const full = (ai: SignInAi) => ai === 'gemini' && geminiReady;
  const [ai, setAi] = useState<SignInAi>(
    () => SIGN_IN_AIS.find((a) => a !== 'gemini' && first(a)) ?? (geminiReady ? 'claude' : 'gemini'),
  );
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const second = ai !== 'gemini' && !first(ai);
  const [nameless, setNameless] = useState(false);
  const nameAt = useRef<HTMLDivElement>(null);

  const add = async () => {
    if (!second) return onPicked(ai, null);
    const label = name.trim();
    if (busy) return;
    if (!label) {
      setNameless(true);
      nameAt.current?.querySelector('input')?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const made = await unwrap(api.accounts.add({ provider: ai === 'codex' ? 'codex' : 'claude', name: label }));
      onPicked(ai, made.id, made.name);
    } catch (e) {
      setProblem(wordsOf(e));
      setBusy(false);
    }
  };
  const words = (a: SignInAi) => {
    if (full(a)) return 'Signed in. It keeps one account on this computer';
    if (a === 'gemini' || first(a)) return 'Not signed in yet';
    const have = of(a);
    return have.length > 1 ? `You have ${have.length} accounts` : 'You have one account';
  };

  return (
    <Dialog
      title="Add another AI or account"
      subtitle="Your browser opens to sign in."
      onClose={onClose}
      dirty={name.trim() !== ''}
      testId="account-add-sheet"
      footer={
        <>
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="main" type="submit" form="account-add" disabled={busy || full(ai)} testId="account-add-create">
            {busy ? 'Adding' : 'Sign in'}
          </Button>
        </>
      }
    >
      <form
        id="account-add"
        className="sp-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="sp-choices" role="group" aria-label="Which AI">
          {SIGN_IN_AIS.map((a) => (
            <ChoiceCard
              key={a}
              leading={<ModelIcon provider={a} size={18} />}
              title={SIGN_IN_NAMES[a]}
              subtitle={words(a)}
              selected={ai === a}
              disabled={full(a)}
              onClick={() => setAi(a)}
              testId={`account-add-${a}`}
            />
          ))}
        </div>
        {second && (
          <div ref={nameAt}>
            <Field
              label="Name for the new account"
              htmlFor="account-add-name"
              hint="Each account keeps its own sign-in. A chat stays on the account it began with."
            >
              <TextInput
                id="account-add-name"
                value={name}
                maxLength={40}
                placeholder="For example: Work"
                aria-invalid={nameless || undefined}
                aria-describedby={nameless ? 'account-add-nameless' : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameless(false);
                }}
                testId="account-add-name"
              />
              {nameless && (
                <p className="sp-problem" id="account-add-nameless" role="alert">
                  Give it a name first.
                </p>
              )}
            </Field>
          </div>
        )}
        {problem && (
          <p className="sp-problem" role="alert">
            {problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}
