import { useMemo, useState } from 'react';
import { keyForm } from '../../electron/shared/ai-keys';
import { DEFAULT_ICON, PROFILE_COLORS, type ConnectionKind } from '../../electron/shared/profiles';
import { api, unwrap } from '../api';
import { Select } from '../components/Select';
import type { ProfilesStoreValue } from '../public-ui/profilesStore';
import { Button, Card, Dialog, Field, TextInput } from '../ui';

type KeyKind = 'anthropic' | 'openai' | 'gemini' | 'openai-compatible';

const KEY_KINDS: { value: KeyKind; label: string; needsUrl?: boolean }[] = [
  { value: 'anthropic', label: 'Anthropic (Claude)' },
  { value: 'openai', label: 'OpenAI (ChatGPT)' },
  { value: 'gemini', label: 'Google Gemini' },
  { value: 'openai-compatible', label: 'OpenRouter or another server', needsUrl: true },
];

export interface AddKeyDialogProps {
  store: ProfilesStoreValue;
  onClose(): void;
  onConnected(result: { profileId: string; owner: string; untested?: boolean }): void;
}

/**
 * Clean single-field API key dialog (d-pop-key from signin.md).
 * Identifies whose key it is while typed, tests it via api.aiSignIn.addKey, creates a profile,
 * empties the field immediately, and never shows the key again.
 */
export function AddKeyDialog({ store, onClose, onConnected }: AddKeyDialogProps) {
  const [rawKey, setRawKey] = useState('');
  const [needKind, setNeedKind] = useState(false);
  const [kind, setKind] = useState<KeyKind>('openai-compatible');
  const [baseUrl, setBaseUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [mayKeep, setMayKeep] = useState(false);
  const [needModel, setNeedModel] = useState<{
    connectionId: string;
    connectionKind: ConnectionKind;
    owner: string;
    models: { id: string; name: string }[];
  } | null>(null);
  const [manualModel, setManualModel] = useState('');

  const detected = useMemo(() => (rawKey.trim() ? keyForm(rawKey) : null), [rawKey]);

  const createProfileAndFinish = async (
    connectionId: string,
    connectionKind: ConnectionKind,
    owner: string,
    modelId: string,
    untested?: boolean,
  ) => {
    const existing = store.profiles.find((p) => p.connectionId === connectionId);
    if (existing) {
      setRawKey('');
      onConnected({ profileId: existing.id, owner, untested });
      return;
    }
    const added = await store.addProfile({
      name: owner,
      connectionId,
      model: modelId,
      color: PROFILE_COLORS[2],
      icon: DEFAULT_ICON[connectionKind],
      effort: null,
    });
    if (!added) {
      setErrorText('Could not create the AI profile. Please try again.');
      return;
    }
    setRawKey('');
    onConnected({ profileId: added.id, owner, untested });
  };

  const submit = async (untested = false) => {
    if (busy) return;
    const key = rawKey.trim();
    if (!key) {
      setErrorText('Paste your API key first.');
      return;
    }
    setBusy(true);
    setErrorText(null);
    setMayKeep(false);
    try {
      const payload: Parameters<typeof api.aiSignIn.addKey>[0] = {
        key,
        ...(needKind ? { kind } : {}),
        ...(needKind && kind === 'openai-compatible' && baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
        ...(untested ? { untested: true } : {}),
      };
      const r = await unwrap(api.aiSignIn.addKey(payload));
      if (!r.ok) {
        if (r.why === 'whose') {
          setNeedKind(true);
          setErrorText(r.problem.text);
        } else {
          setErrorText(r.problem.text);
          setMayKeep(r.mayKeep);
        }
        return;
      }
      await store.refresh();
      setRawKey('');
      if (r.suggested) {
        await createProfileAndFinish(r.connection.id, r.connection.kind, r.owner, r.suggested, untested);
      } else {
        setNeedModel({
          connectionId: r.connection.id,
          connectionKind: r.connection.kind,
          owner: r.owner,
          models: r.models,
        });
        setManualModel(r.models[0]?.id ?? '');
      }
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submitManualModel = async () => {
    if (!needModel || !manualModel.trim() || busy) return;
    setBusy(true);
    setErrorText(null);
    try {
      await createProfileAndFinish(
        needModel.connectionId,
        needModel.connectionKind,
        needModel.owner,
        manualModel.trim(),
        true,
      );
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={needModel ? `Pick a model for ${needModel.owner}` : 'Use your API key'}
      subtitle={
        needModel
          ? 'Your key was kept without a live check. Type the model name you want to use.'
          : 'Your key stays encrypted on this computer and is never shown again.'
      }
      dirty={Boolean(rawKey.trim() || baseUrl.trim() || manualModel.trim())}
      onClose={onClose}
      testId="dialog-add-key"
      footer={
        <>
          <Button kind="plain" onClick={onClose} data-cancel>
            Cancel
          </Button>
          {needModel ? (
            <Button
              kind="main"
              disabled={busy || !manualModel.trim()}
              onClick={() => void submitManualModel()}
              testId="add-key-model-save"
            >
              {busy ? 'Saving...' : 'Save model'}
            </Button>
          ) : (
            <Button
              kind="main"
              disabled={busy || !rawKey.trim()}
              onClick={() => void submit(false)}
              testId="add-key-submit"
            >
              {busy ? 'Checking...' : 'Check and save'}
            </Button>
          )}
        </>
      }
    >
      {needModel ? (
        <div className="fs-dialog-body">
          <Field label="Model name" htmlFor="fs-manual-model">
            <TextInput
              id="fs-manual-model"
              autoFocus
              value={manualModel}
              onChange={(e) => setManualModel(e.target.value)}
              placeholder="For example: gpt-5 or claude-sonnet-4-5"
              testId="add-key-model-input"
            />
          </Field>
          {errorText && (
            <p className="fs-error-line" role="alert">
              {errorText}
            </p>
          )}
        </div>
      ) : (
        <div className="fs-dialog-body">
          <Field
            label="API key"
            htmlFor="fs-api-key"
            hint={
              detected?.is === 'key'
                ? `Looks like a ${detected.owner.name} key.`
                : detected?.is === 'other' && detected.what !== 'empty'
                  ? `This is ${detected.what}.`
                  : 'Paste the key from Anthropic, OpenAI, Google Gemini, OpenRouter, or another server.'
            }
          >
            <TextInput
              id="fs-api-key"
              type="password"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={rawKey}
              onChange={(e) => {
                setRawKey(e.target.value);
                setErrorText(null);
                setMayKeep(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && rawKey.trim()) {
                  e.preventDefault();
                  void submit(false);
                }
              }}
              placeholder="sk-..."
              testId="add-key-input"
            />
          </Field>

          {needKind && (
            <div className="fs-dialog-body">
              <Field label="Which company is this key from?" htmlFor="fs-key-kind">
                <Select
                  id="fs-key-kind"
                  className="ui-input"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as KeyKind)}
                  data-testid="add-key-kind"
                >
                  {KEY_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              </Field>
              {kind === 'openai-compatible' && (
                <Field label="Server address (base URL)" htmlFor="fs-key-url">
                  <TextInput
                    id="fs-key-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://openrouter.ai/api/v1"
                    testId="add-key-url"
                  />
                </Field>
              )}
            </div>
          )}

          {errorText && (
            <Card padded tone="danger" testId="add-key-error">
              <p role="alert">{errorText}</p>
              {mayKeep && (
                <div style={{ marginTop: 10 }}>
                  <Button
                    kind="plain"
                    size="sm"
                    disabled={busy}
                    onClick={() => void submit(true)}
                    testId="add-key-keep-anyway"
                  >
                    Keep it anyway
                  </Button>
                </div>
              )}
            </Card>
          )}
        </div>
      )}
    </Dialog>
  );
}
