// "Use an API key": works out whose it is, tests it, and has an AI on it say hello. The key goes to the main process
// once and never comes back; the field is emptied as soon as it is kept.
import { useState } from 'react';
import { keyForm } from '../../../electron/shared/ai-keys';
import { DEFAULT_ICON, PROFILE_COLORS, type Connection } from '../../../electron/shared/profiles';
import type { AiProblem } from '../../../electron/shared/sign-in';
import { api, unwrap } from '../../api';
import type { ProfilesStoreValue } from '../../public-ui/profilesStore';
import { Button, Card, Dialog, Field, Row, Select, Switch, TextInput } from '../../ui';
import { wordsOf } from '../parts';

type Whose = 'auto' | 'anthropic' | 'openai' | 'gemini' | 'openrouter' | 'server' | 'ollama';

const WHOSE: readonly { id: Whose; name: string; page?: string }[] = [
  { id: 'auto', name: 'Work it out from the key' },
  { id: 'anthropic', name: 'Anthropic', page: 'https://platform.claude.com/settings/keys' },
  { id: 'openai', name: 'OpenAI', page: 'https://platform.openai.com/api-keys' },
  { id: 'gemini', name: 'Google', page: 'https://aistudio.google.com/apikey' },
  { id: 'openrouter', name: 'OpenRouter', page: 'https://openrouter.ai/settings/keys' },
  { id: 'server', name: 'My own server' },
  { id: 'ollama', name: 'Ollama' },
];
const OPENROUTER = 'https://openrouter.ai/api/v1';
const OLLAMA = 'http://127.0.0.1:11434';

type Step =
  | { at: 'form' }
  | { at: 'pick'; connection: Connection; models: { id: string; name: string }[] }
  | { at: 'hello'; name: string }
  | { at: 'done'; name: string; answer: string; profile: string }
  /** The key is kept; the AI on it didn't answer. */
  | { at: 'kept'; name: string; problem: AiProblem; profile: string };

export function KeyDialog({ store, onClose }: { store: ProfilesStoreValue; onClose(): void }) {
  const [whose, setWhose] = useState<Whose>('auto');
  const [key, setKey] = useState('');
  const [address, setAddress] = useState('');
  const [step, setStep] = useState<Step>({ at: 'form' });
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AiProblem | string | null>(null);
  const [mayKeep, setMayKeep] = useState(false);

  const own = whose === 'server' || whose === 'ollama';
  const form = key.trim() ? keyForm(key) : null;
  const clear = () => {
    setProblem(null);
    setMayKeep(false);
  };

  const greet = async (profile: string, name: string) => {
    setStep({ at: 'hello', name });
    const said = await unwrap(api.aiSignIn.hello({ profile }));
    setStep(
      said.ok
        ? { at: 'done', name, answer: said.answer, profile }
        : { at: 'kept', name, problem: said.problem, profile },
    );
  };
  /** The AI that runs on it, so it can be picked in a chat. */
  const makeVersion = async (connection: Connection, id: string) => {
    const have = store.profiles.find((p) => p.connectionId === connection.id && p.model === id);
    const used = new Set(store.profiles.map((p) => p.color.toLowerCase()));
    const made =
      have ??
      (await store.addProfile({
        name: connection.label.slice(0, 40),
        connectionId: connection.id,
        model: id,
        icon: DEFAULT_ICON[connection.kind],
        color: PROFILE_COLORS.find((c) => !used.has(c.toLowerCase())) ?? PROFILE_COLORS[0],
        effort: null,
      }));
    await greet(made.id, made.name);
  };

  const attempt = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    clear();
    try {
      await work();
    } catch (e) {
      setProblem(wordsOf(e));
      setStep((s) => (s.at === 'hello' ? { at: 'form' } : s));
    } finally {
      setBusy(false);
    }
  };

  /** A server that asks for no key, like Ollama. */
  const addOpen = async () => {
    const baseUrl = address.trim() || (whose === 'ollama' ? OLLAMA : '');
    const before = store.connections.find((c) => c.baseUrl === baseUrl && !c.hasKey);
    const made =
      before ??
      (await store.addConnection({
        kind: whose === 'ollama' ? 'ollama' : 'openai-compatible',
        label: whose === 'ollama' ? 'Ollama' : 'My server',
        baseUrl,
        key: null,
      }));
    const checked = await store.checkConnection(made.id);
    if (!checked.check?.ok) {
      if (!before) await store.removeConnection(made.id);
      throw new Error(checked.check?.detail ?? 'It did not answer.');
    }
    const models = await store.fetchConnectionModels(made.id).catch(() => []);
    setModel(models[0]?.id ?? '');
    setStep({ at: 'pick', connection: made, models });
  };
  const addKey = async (untested: boolean) => {
    const baseUrl = whose === 'server' ? address.trim() : whose === 'openrouter' ? OPENROUTER : undefined;
    const kind =
      whose === 'auto'
        ? undefined
        : whose === 'server' || whose === 'openrouter'
          ? ('openai-compatible' as const)
          : whose === 'ollama'
            ? undefined
            : whose;
    const r = await unwrap(
      api.aiSignIn.addKey({
        key,
        ...(kind ? { kind } : {}),
        ...(baseUrl ? { baseUrl } : {}),
        ...(whose === 'openrouter' ? { label: 'OpenRouter' } : whose === 'server' ? { label: 'My server' } : {}),
        ...(untested ? { untested } : {}),
      }),
    );
    if (!r.ok) {
      setProblem(r.problem);
      setMayKeep(r.mayKeep);
      return;
    }
    setKey('');
    await store.refresh();
    if (r.suggested) return makeVersion(r.connection, r.suggested);
    setModel('');
    setStep({ at: 'pick', connection: r.connection, models: r.models });
  };
  const send = (untested = false) => attempt(() => (own && !key.trim() ? addOpen() : addKey(untested)));

  const page = WHOSE.find((w) => w.id === (form?.is === 'key' ? form.owner.kind : whose))?.page;
  const ready = own ? whose === 'ollama' || address.trim() !== '' : key.trim() !== '';
  const inNew = step.at === 'done' && store.newChats?.chosen === step.profile;
  const onlyThis = step.at === 'done' && store.newChats?.ai.profileId === step.profile;
  const ended = step.at === 'done' || step.at === 'kept';

  return (
    <Dialog
      title={step.at === 'done' ? `${step.name} is ready` : step.at === 'kept' ? 'The key is kept' : 'Use an API key'}
      subtitle={
        ended ? undefined : 'A key is like a password that lets Nightport use an AI you pay for by the message.'
      }
      onClose={onClose}
      dirty={step.at === 'form' && key.trim() !== ''}
      testId="key-dialog"
      footer={
        ended ? (
          <>
            {step.at === 'kept' && (
              <Button kind="quiet" disabled={busy} onClick={() => void attempt(() => greet(step.profile, step.name))}>
                Try again
              </Button>
            )}
            <Button kind="main" onClick={onClose} testId="key-done">
              Done
            </Button>
          </>
        ) : (
          <>
            <Button kind="quiet" onClick={onClose}>
              {step.at === 'form' ? 'Cancel' : 'Close'}
            </Button>
            {mayKeep && (
              <Button disabled={busy} onClick={() => void send(true)} testId="key-keep">
                Keep it anyway
              </Button>
            )}
            <Button
              kind="main"
              type="submit"
              form="key-form"
              disabled={busy || (step.at === 'form' ? !ready : !model.trim())}
              testId="key-save"
            >
              {busy ? 'Testing' : step.at === 'form' ? 'Test and save' : 'Use this model'}
            </Button>
          </>
        )
      }
    >
      <form
        id="key-form"
        className="sp-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (step.at === 'form' && ready) void send();
          if (step.at === 'pick' && model.trim()) void attempt(() => makeVersion(step.connection, model.trim()));
        }}
      >
        {step.at === 'form' && (
          <>
            <Field label="Whose key is it?" htmlFor="key-whose">
              <Select
                id="key-whose"
                value={whose}
                onChange={(e) => {
                  setWhose(e.target.value as Whose);
                  clear();
                }}
                data-testid="key-whose"
              >
                {WHOSE.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
            </Field>
            {own && (
              <Field
                label="Its address"
                htmlFor="key-address"
                hint={
                  whose === 'ollama'
                    ? 'Leave it empty for Ollama on this computer.'
                    : 'The part before /chat/completions. It often ends in /v1.'
                }
              >
                <TextInput
                  id="key-address"
                  value={address}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={whose === 'ollama' ? OLLAMA : 'https://my-server.example/v1'}
                  onChange={(e) => {
                    setAddress(e.target.value);
                    clear();
                  }}
                  testId="key-address"
                />
              </Field>
            )}
            {whose !== 'ollama' && (
              <Field
                label={own ? 'Its key, if it has one' : 'Paste the key'}
                htmlFor="key-field"
                hint={
                  form?.is === 'key' && whose === 'auto'
                    ? `This is a key from ${form.owner.name}.`
                    : form?.is === 'other'
                      ? `This is ${form.what}.`
                      : 'It stays on this computer, locked away.'
                }
              >
                <TextInput
                  id="key-field"
                  type="password"
                  value={key}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setKey(e.target.value);
                    clear();
                  }}
                  testId="key-field"
                />
              </Field>
            )}
            {!own &&
              (page ? (
                <p className="sp-note">
                  No key yet?{' '}
                  <a className="sp-link" href={page} target="_blank" rel="noopener noreferrer">
                    Show me where to get one
                  </a>
                </p>
              ) : (
                <p className="sp-note">No key yet? Pick the company above, and this shows you where to get one.</p>
              ))}
          </>
        )}
        {step.at === 'pick' && (
          <Field
            label="Which model?"
            htmlFor="key-model"
            hint="It is kept as one of your own versions. You can add more on the same key."
          >
            {step.models.length ? (
              <Select id="key-model" value={model} onChange={(e) => setModel(e.target.value)} data-testid="key-model">
                {step.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            ) : (
              <TextInput
                id="key-model"
                value={model}
                spellCheck={false}
                placeholder="The model's name, as its maker writes it"
                onChange={(e) => setModel(e.target.value)}
                testId="key-model"
              />
            )}
          </Field>
        )}
        {step.at === 'hello' && <p role="status">The key works. Saying hello to {step.name}. A few seconds.</p>}
        {step.at === 'done' && (
          <div className="sp-stack" role="status" data-testid="key-hello">
            <p>{step.answer}</p>
            <p className="sp-note">Pick {step.name} under the message box of any chat.</p>
            <Card>
              <Row
                title="Use it for new chats?"
                subtitle={
                  inNew
                    ? 'Every new chat starts on it and is paid by the message'
                    : onlyThis
                      ? 'They start on it already, as long as no other AI is ready'
                      : 'Off: new chats start on the AI they start on now'
                }
                trailing={
                  <Switch
                    checked={inNew}
                    onChange={(on) =>
                      void store.setForNewChats(on ? step.profile : null).catch((e: unknown) => setProblem(wordsOf(e)))
                    }
                    label="Use it for new chats"
                    testId="key-for-new-chats"
                  />
                }
              />
            </Card>
          </div>
        )}
        {step.at === 'kept' && (
          <div role="alert">
            <strong>{step.problem.title}</strong>
            <p className="sp-note">{step.problem.text}</p>
          </div>
        )}
        {problem && (
          <div className="sp-problem" role="alert" data-testid="key-problem">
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
