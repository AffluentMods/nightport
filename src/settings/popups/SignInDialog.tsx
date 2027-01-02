// Signing in to an AI from Settings: its own program opens the browser, and this follows along (electron/sign-in).
// The X and Escape leave it running, and the account's row says so; Cancel ends it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { SIGN_IN_NAMES, type HelloResult, type SignInAi, type SignInStatus } from '../../../electron/shared/sign-in';
import { checkReadiness } from '../../aiReady';
import { api, unwrap } from '../../api';
import { claudeAccountsChanged } from '../../claudeAccounts';
import { InstallSteps } from '../../components/InstallSteps';
import { Button, Card, Dialog, Field, Fold, Row, TextInput } from '../../ui';
import { wordsOf } from '../parts';

export function SignInDialog({
  ai,
  account: first,
  name,
  added,
  follow = false,
  onChanged,
  onFreeAi,
  onClose,
}: {
  ai: SignInAi;
  /** Which of my accounts on it; null is the program's own. */
  account: string | null;
  /** What the account is called, when there are several. */
  name?: string;
  /** It was added a moment ago under this name. It goes again when the sign-in fails, so trying again adds it again. */
  added?: string;
  /** It is running already: show it, don't start another. */
  follow?: boolean;
  onChanged(): void;
  /** The free AI on this computer, for the one problem it is the answer to. */
  onFreeAi?(): void;
  onClose(): void;
}) {
  const [status, setStatus] = useState<SignInStatus | null>(null);
  const [hello, setHello] = useState<HelloResult | 'asking' | null>(null);
  const [code, setCode] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const begun = useRef(false);
  const label = SIGN_IN_NAMES[ai];
  const [account, setAccount] = useState(first);

  const run = useCallback((call: () => Promise<SignInStatus>) => {
    setBusy(true);
    setSaid(null);
    return call()
      .then(setStatus)
      .catch((e: unknown) => setSaid(wordsOf(e)))
      .finally(() => setBusy(false));
  }, []);
  const start = useCallback(
    (again = true) =>
      run(async () => {
        let to = account;
        if (to && added && ai !== 'gemini') {
          const all = await unwrap(api.accounts.list({ status: false }));
          if (!all.some((a) => a.provider === ai && a.id === to)) {
            to = (await unwrap(api.accounts.add({ provider: ai, name: added }))).id;
            setAccount(to);
          }
        }
        return unwrap(api.aiSignIn.start({ ai, account: to, again }));
      }),
    [run, ai, account, added],
  );

  useEffect(() => {
    const stop = api.aiSignIn.onChanged((s) => s.ai === ai && setStatus(s));
    // Once, also when React mounts this twice.
    if (!begun.current) {
      begun.current = true;
      void (follow ? run(() => unwrap(api.aiSignIn.status({ ai }))) : start());
    }
    return stop;
  }, [ai, follow, run, start]);

  const sayHello = useCallback(() => {
    setHello('asking');
    unwrap(api.aiSignIn.hello({ ai, account }))
      .then(setHello)
      .catch((e: unknown) => {
        setHello(null);
        setSaid(wordsOf(e));
      });
  }, [ai, account]);

  const done = status?.state === 'done';
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    if (!done) return;
    claudeAccountsChanged();
    checkReadiness(true);
    changed.current();
    sayHello();
  }, [done, sayHello]);

  const problem =
    status?.state === 'failed' ? status.problem : hello && hello !== 'asking' && !hello.ok ? hello.problem : null;
  const needsProgram = problem?.step === 'get-program' || problem?.step === 'update-program';
  const [checked, setChecked] = useState(false);
  const checkProgram = () => {
    setChecked(false);
    setHello(null);
    // Somebody who is signed in already needs no browser.
    void start(false).then(() => setChecked(true));
  };
  const help = () => {
    if (!problem) return;
    if (needsProgram) return void unwrap(api.aiSignIn.openPage({ ai })).catch((e: unknown) => setSaid(wordsOf(e)));
    if (problem.step === 'other-ai') return onClose();
    if (problem.step === 'free-ai') return onFreeAi ? onFreeAi() : onClose();
    if (problem.step === 'try-again' && done) return sayHello();
    setHello(null);
    void start();
  };

  const waiting = !status || status.state === 'starting' || status.state === 'waiting';
  const title = done
    ? hello === 'asking' || !hello
      ? `Signed in to ${label}`
      : hello.ok
        ? `${label} is ready`
        : `${label} is signed in, but does not answer`
    : `Sign in to ${label}`;

  return (
    <Dialog
      title={name ? `${title} (${name})` : title}
      subtitle={
        waiting
          ? `Your browser ${status?.state === 'waiting' ? 'opened' : 'opens'}. Finish there and come back.`
          : undefined
      }
      onClose={onClose}
      testId="sign-in-dialog"
      footer={
        done ? (
          <>
            {problem && (
              <Button kind="quiet" onClick={onClose}>
                Close
              </Button>
            )}
            {problem ? (
              <Button kind="main" onClick={help} testId="sign-in-help">
                {problem.button}
              </Button>
            ) : (
              <Button kind="main" onClick={onClose} testId="sign-in-done">
                Done
              </Button>
            )}
          </>
        ) : problem ? (
          <>
            <Button kind="quiet" onClick={onClose}>
              Close
            </Button>
            <Button kind={needsProgram ? 'plain' : 'main'} disabled={busy} onClick={help} testId="sign-in-help">
              {problem.button}
            </Button>
            {needsProgram && (
              <Button kind="main" disabled={busy} onClick={checkProgram} testId="sign-in-check-again">
                {busy
                  ? 'Checking'
                  : problem.step === 'update-program'
                    ? 'I updated it, check again'
                    : 'I installed it, check again'}
              </Button>
            )}
          </>
        ) : (
          <>
            <Button
              kind="quiet"
              onClick={() => {
                void unwrap(api.aiSignIn.cancel({ ai }))
                  .catch(() => undefined)
                  .then(() => changed.current());
                onClose();
              }}
              testId="sign-in-cancel"
            >
              Cancel
            </Button>
            <Button
              kind="main"
              disabled={busy || status?.state !== 'waiting'}
              onClick={() =>
                void run(async () => {
                  const s = await unwrap(api.aiSignIn.check({ ai }));
                  if (s.state === 'waiting')
                    setSaid(`${label} says you are not signed in yet. Finish in your browser.`);
                  return s;
                })
              }
              testId="sign-in-check"
            >
              I am signed in
            </Button>
          </>
        )
      }
    >
      {problem ? (
        <div role="alert" data-testid="sign-in-problem">
          <strong>{problem.title}</strong>
          <p className="sp-note">{problem.text}</p>
          {needsProgram && <InstallSteps ai={ai} update={problem.step === 'update-program'} />}
          {needsProgram && checked && !busy && (
            <p className="sp-note" role="status" data-testid="sign-in-not-there">
              Not there yet. Wait until the installer says it is done, then check again.
            </p>
          )}
        </div>
      ) : done ? (
        <div role="status" data-testid="sign-in-hello">
          {hello && hello !== 'asking' && hello.ok ? (
            <Card padded>
              <p>{hello.answer}</p>
            </Card>
          ) : (
            <Row
              leading={<span className="sp-spinner" aria-hidden="true" />}
              title={`Saying hello to ${label}`}
              subtitle="A few seconds"
            />
          )}
        </div>
      ) : (
        <>
          <Card>
            <Row
              leading={<span className="sp-spinner" aria-hidden="true" />}
              title="Waiting for your browser"
              subtitle="This goes on by itself"
            />
          </Card>
          {status?.wantsCode && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const given = code.trim();
                if (!given) return;
                setCode('');
                void run(() => unwrap(api.aiSignIn.giveCode({ ai, code: given })));
              }}
            >
              <Field label="The page shows a code. Paste it here" htmlFor="sign-in-code">
                <div className="sp-inline">
                  <TextInput
                    id="sign-in-code"
                    value={code}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setCode(e.target.value)}
                    testId="sign-in-code"
                  />
                  <Button type="submit" disabled={busy || !code.trim()} testId="sign-in-code-send">
                    Use it
                  </Button>
                </div>
              </Field>
            </form>
          )}
          <Fold summary="Nothing happened?">
            <div className="sp-buttons">
              <Button
                size="sm"
                disabled={status?.state !== 'waiting'}
                onClick={() => void run(() => unwrap(api.aiSignIn.openAgain({ ai })))}
                testId="sign-in-again"
              >
                Open the browser again
              </Button>
              {status?.hasLink && (
                <Button
                  size="sm"
                  onClick={() =>
                    void run(() => unwrap(api.aiSignIn.copyLink({ ai }))).then(() =>
                      setSaid((now) => now ?? 'Copied. Paste it in any browser.'),
                    )
                  }
                  testId="sign-in-copy"
                >
                  Copy the link
                </Button>
              )}
            </div>
          </Fold>
        </>
      )}
      {said && (
        <p className="sp-note" role="status" data-testid="sign-in-said">
          {said}
        </p>
      )}
    </Dialog>
  );
}
