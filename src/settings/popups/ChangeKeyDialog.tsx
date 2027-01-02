// "Change" beside a key: its name, a new key in its place, and for a server of my own its address. A new key is tested
// first: until it works, the one that is there stays and is used. The key goes to the main process once and never
// comes back.
import { useEffect, useState } from 'react';
import type { Connection } from '../../../electron/shared/profiles';
import type { AiProblem } from '../../../electron/shared/sign-in';
import { api, unwrap } from '../../api';
import { isPublicConnectionKind } from '../../public-ui/catalog';
import type { ProfilesStoreValue } from '../../public-ui/profilesStore';
import { useRedactor } from '../../recording';
import { Button, Card, Dialog, Field, Row, Switch, TextInput } from '../../ui';
import { wordsOf } from '../parts';

export function ChangeKeyDialog({
  store,
  connection: was,
  onSaved,
  onClose,
}: {
  store: ProfilesStoreValue;
  connection: Connection;
  /** What happened, in a sentence. */
  onSaved(said: string): void;
  onClose(): void;
}) {
  const r = useRedactor();
  const [name, setName] = useState(was.label);
  const [address, setAddress] = useState(was.baseUrl ?? '');
  const [key, setKey] = useState('');
  const [noKey, setNoKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AiProblem | string | null>(null);
  const [mayKeep, setMayKeep] = useState(false);

  const { pauseFocusRefresh } = store;
  useEffect(() => pauseFocusRefresh(), [pauseFocusRefresh]);

  const server = was.kind === 'openai-compatible' || was.kind === 'ollama';
  const signIn = !isPublicConnectionKind(was.kind);
  const hasAddress = server || was.baseUrl !== null;
  const moved = hasAddress && address.trim() !== (was.baseUrl ?? '');
  const newKey = key.trim();
  const dropsKey = server && noKey && was.hasKey;
  const tests = newKey !== '' || moved || dropsKey;
  const changed = tests || name.trim() !== was.label;
  // A key goes only to the address it was entered for.
  const wantsKey = moved && was.hasKey && !noKey && !newKey;
  const clear = () => {
    setProblem(null);
    setMayKeep(false);
  };

  const save = async (untested = false) => {
    if (busy) return;
    setBusy(true);
    clear();
    const label = name.trim();
    const shown = r.name(label);
    try {
      if (newKey) {
        const said = await unwrap(
          api.aiSignIn.addKey({
            key,
            replaces: was.id,
            label,
            ...(hasAddress ? { baseUrl: address.trim() || null } : {}),
            ...(untested ? { untested } : {}),
          }),
        );
        if (!said.ok) {
          setProblem(said.problem);
          setMayKeep(said.mayKeep);
          return;
        }
        setKey('');
        await store.refresh();
        onSaved(
          untested
            ? `"${shown}" has the new key. It is not tested yet.`
            : `The new key works. "${shown}" uses it from the next message.`,
        );
        return;
      }
      await store.updateConnection(was.id, {
        label,
        ...(moved ? { baseUrl: address.trim() || null } : {}),
        ...(dropsKey ? { key: null } : {}),
      });
      if (!moved && !dropsKey) {
        onSaved(`The name is "${shown}" now.`);
        return;
      }
      const checked = await store.checkConnection(was.id);
      if (checked.check?.ok) {
        onSaved(`"${shown}" works.`);
        return;
      }
      // A key that was taken away can't be put back: only the address can.
      if (!dropsKey) await store.updateConnection(was.id, { label: was.label, baseUrl: was.baseUrl });
      const why = checked.check?.detail ?? 'it did not answer';
      if (dropsKey) onSaved(`"${shown}" has no key any more. It did not answer when it was tested: ${why}.`);
      else setProblem(`That address did not answer: ${why}. Nothing was changed.`);
    } catch (e) {
      setProblem(wordsOf(e));
    } finally {
      setBusy(false);
    }
  };

  const ready = name.trim() !== '' && changed && !wantsKey;
  return (
    <Dialog
      title={`Change "${r.name(was.label)}"`}
      subtitle={signIn ? undefined : 'A new key is tested first. Until it works, the one you have stays.'}
      onClose={onClose}
      dirty={changed}
      testId="change-key-dialog"
      footer={
        <>
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          {mayKeep && (
            <Button disabled={busy} onClick={() => void save(true)} testId="change-key-keep">
              Use it anyway
            </Button>
          )}
          <Button kind="main" type="submit" form="change-key-form" disabled={busy || !ready} testId="change-key-save">
            {busy ? (tests ? 'Testing' : 'Saving') : tests ? 'Test and save' : 'Save'}
          </Button>
        </>
      }
    >
      <form
        id="change-key-form"
        className="sp-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void save();
        }}
      >
        <Field label="Name" htmlFor="change-key-name">
          <TextInput
            id="change-key-name"
            className="recording-cover"
            value={name}
            maxLength={60}
            onChange={(e) => {
              setName(e.target.value);
              clear();
            }}
            testId="change-key-name"
          />
        </Field>
        {hasAddress && !signIn && (
          <Field
            label="Its address"
            htmlFor="change-key-address"
            hint={wantsKey ? 'For another address, paste the key again: it is only sent where you entered it for.' : ''}
          >
            <TextInput
              id="change-key-address"
              className="recording-cover"
              value={address}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => {
                setAddress(e.target.value);
                clear();
              }}
              testId="change-key-address"
            />
          </Field>
        )}
        {!signIn && (
          <Field
            label={was.hasKey ? 'A new key' : 'Its key'}
            htmlFor="change-key-field"
            hint={
              was.hasKey
                ? 'Leave it empty to keep the key you have. It stays on this computer, locked away.'
                : 'It stays on this computer, locked away.'
            }
          >
            <TextInput
              id="change-key-field"
              type="password"
              value={key}
              disabled={noKey}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setKey(e.target.value);
                clear();
              }}
              testId="change-key-field"
            />
          </Field>
        )}
        {server && was.hasKey && (
          <Card>
            <Row
              title="It needs no key"
              subtitle="Deletes the one it has from this computer"
              trailing={
                <Switch
                  checked={noKey}
                  onChange={(on) => {
                    setNoKey(on);
                    setKey('');
                    clear();
                  }}
                  label="It needs no key"
                  testId="change-key-none"
                />
              }
            />
          </Card>
        )}
        {problem && (
          <div className="sp-problem" role="alert" data-testid="change-key-problem">
            {typeof problem === 'string' ? (
              problem
            ) : (
              <>
                <strong>{problem.title}</strong>
                <p>{problem.text}</p>
              </>
            )}
          </div>
        )}
      </form>
    </Dialog>
  );
}
