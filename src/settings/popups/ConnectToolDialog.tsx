// "Connect a tool": paste what its page gives, see exactly what would run or be asked, and only then let it. The test
// starts the tool, so it waits for a yes of its own; nothing is kept before the last button.
import { useMemo, useRef, useState } from 'react';
import {
  joinCommandLine,
  mcpName,
  type McpProbeResult,
  type McpServerInput,
  type McpState,
  type ParsedMcpServer,
} from '../../../electron/shared/mcp';
import { api, unwrap } from '../../api';
import { Button, Card, Dialog, Field, Fold, TextArea, TextInput } from '../../ui';
import { wordsOf } from '../parts';
import { readPasted } from '../pasted-tool';
import { toolTrouble } from '../tool-trouble';

type Step = 'paste' | 'ask' | 'testing' | 'found';

export function ConnectToolDialog({
  taken,
  onSaved,
  onForm,
  onClose,
}: {
  /** Names of the tools there are already. */
  taken: readonly string[];
  onSaved(state: McpState, name: string, tested: McpProbeResult | null, more: ParsedMcpServer[]): void;
  /** The full form, with what was pasted in it. */
  onForm(tool: ParsedMcpServer | null): void;
  onClose(): void;
}) {
  const [text, setText] = useState('');
  const [step, setStep] = useState<Step>('paste');
  const [name, setName] = useState('');
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [result, setResult] = useState<McpProbeResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** A test that comes back after Back was pressed is not for this any more. */
  const turn = useRef(0);

  const read = useMemo(() => readPasted(text), [text]);
  const tool = read?.is === 'tools' ? read.tools[0]! : null;
  const more = read?.is === 'tools' ? read.tools.slice(1) : [];
  const local = tool?.transport === 'stdio';
  const called = mcpName(name);
  const missing = tool?.placeholders.filter((p) => !keys[p]?.trim()) ?? [];

  const look = () => {
    if (!tool) return;
    let free = tool.name || 'my_tool';
    for (let n = 2; taken.includes(free); n++) free = `${(tool.name || 'my_tool').slice(0, 36)}_${n}`;
    setName(free);
    setKeys({});
    setProblem(null);
    setStep('ask');
  };
  const input = (): McpServerInput => ({
    name: called,
    transport: tool!.transport,
    command: tool!.command,
    args: tool!.args,
    url: tool!.url,
    secrets: tool!.secrets.map((s) => ({
      name: s.name,
      value: tool!.placeholders.includes(s.name) ? (keys[s.name] ?? '').trim() : s.value,
    })),
  });
  const back = (to: Step) => {
    turn.current++;
    setResult(null);
    setProblem(null);
    setStep(to);
  };
  const test = async () => {
    const mine = ++turn.current;
    setProblem(null);
    setStep('testing');
    try {
      const r = await unwrap(api.mcp.probe({ server: input(), replacing: null }));
      if (turn.current !== mine) return;
      setResult(r);
      setStep('found');
    } catch (e) {
      if (turn.current !== mine) return;
      setProblem(wordsOf(e));
      setStep('ask');
    }
  };
  const save = async () => {
    setSaving(true);
    setProblem(null);
    try {
      const state = await unwrap(api.mcp.save({ server: input(), replacing: null }));
      onSaved(state, called, result?.ok ? result : null, more);
    } catch (e) {
      setProblem(wordsOf(e));
      setSaving(false);
    }
  };
  const signIn = async () => {
    const mine = ++turn.current;
    setProblem(null);
    setStep('testing');
    try {
      const r = await unwrap(api.mcp.oauthSignIn({ server: input(), replacing: null, save: false }));
      if (turn.current !== mine) return;
      setResult(r.probe);
      setStep('found');
    } catch (e) {
      if (turn.current !== mine) return;
      setProblem(wordsOf(e));
      setStep('found');
    }
  };

  const footer =
    step === 'paste' ? (
      <>
        <Button kind="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button kind="main" disabled={!tool} onClick={look} testId="tool-check">
          Check it
        </Button>
      </>
    ) : step === 'found' && result?.ok ? (
      <>
        <Button kind="quiet" onClick={() => back('ask')}>
          Back
        </Button>
        <Button kind="main" disabled={saving} onClick={() => void save()} testId="tool-save">
          {saving ? 'Saving' : 'Connect it'}
        </Button>
      </>
    ) : step === 'found' ? (
      <>
        <Button kind="quiet" onClick={() => back('ask')}>
          Back
        </Button>
        {result?.needsAuth && !local ? (
          <Button kind="main" onClick={() => void signIn()} testId="tool-sign-in">
            Sign in in your browser
          </Button>
        ) : (
          <Button kind="main" onClick={() => void test()} testId="tool-again">
            Try again
          </Button>
        )}
      </>
    ) : (
      <>
        <Button kind="quiet" onClick={() => back(step === 'testing' ? 'ask' : 'paste')} data-cancel>
          {step === 'testing' ? 'Stop waiting' : 'Back'}
        </Button>
        <Button
          kind="main"
          disabled={step === 'testing' || !called || taken.includes(called) || missing.length > 0}
          onClick={() => void test()}
          testId="tool-run"
        >
          {step === 'testing' ? 'Trying it' : local ? 'Run it and see' : 'Ask it and see'}
        </Button>
      </>
    );

  return (
    <Dialog
      title={
        step === 'paste'
          ? 'Connect a tool'
          : step === 'found'
            ? result?.ok
              ? 'It works'
              : result?.needsAuth
                ? 'It wants you to sign in'
                : 'It did not answer'
            : local
              ? 'Run this on your computer?'
              : 'Ask this address?'
      }
      subtitle={
        step === 'paste'
          ? "Paste what the tool's page tells you to copy. Nightport works out the rest."
          : step === 'found'
            ? undefined
            : 'Nothing has run yet. Go on only if you trust who made it.'
      }
      onClose={onClose}
      dirty={text.trim() !== ''}
      testId="connect-tool"
      footer={footer}
    >
      {step === 'paste' && (
        <div className="sp-stack">
          <TextArea
            className="mono"
            value={text}
            rows={5}
            spellCheck={false}
            aria-label="What the tool's page gives you"
            placeholder="Paste a web address, a command or settings"
            onChange={(e) => setText(e.target.value)}
            testId="tool-paste"
          />
          <p className="sp-note" role="status" data-testid="tool-kind">
            {!read
              ? 'This is called an MCP server. A tool can read what your AI sends it, so add only ones you trust.'
              : read.is === 'other'
                ? read.why
                : `${read.from === 'address' ? 'A web address' : read.from === 'command' ? 'A command' : 'Settings'}${read.tools.length > 1 ? ` for ${read.tools.length} tools. They come one after the other` : ''}. Next you see exactly what it does.`}
          </p>
          <button type="button" className="sp-link" onClick={() => onForm(tool)} data-testid="tool-form">
            Fill in everything myself
          </button>
        </div>
      )}

      {(step === 'ask' || step === 'testing') && tool && (
        <div className="sp-stack">
          <Card padded>
            <p className="sp-note">{local ? 'This program starts, with your rights:' : 'This address is asked:'}</p>
            <code className="sp-exact" data-testid="tool-exact">
              {local ? joinCommandLine([tool.command ?? '', ...tool.args]) : tool.url}
            </code>
            {/^(npx|bunx|uvx|pipx|pnpm|docker)$/i.test(tool.command ?? '') && (
              <p className="sp-note">It downloads the tool from the internet first, if it is not here yet.</p>
            )}
            {tool.secrets.length > 0 && (
              <p className="sp-note">
                {local ? 'It is given' : 'Sent with it'}: {tool.secrets.map((s) => s.name).join(', ')}. Kept locked away
                on this computer.
              </p>
            )}
          </Card>
          {tool.placeholders.map((p) => (
            <Field key={p} label={p} htmlFor={`tool-key-${p}`} hint="From the tool's own page or your account there.">
              <TextInput
                id={`tool-key-${p}`}
                type="password"
                autoComplete="off"
                value={keys[p] ?? ''}
                disabled={step === 'testing'}
                onChange={(e) => setKeys((k) => ({ ...k, [p]: e.target.value }))}
              />
            </Field>
          ))}
          <Field
            label="Name"
            htmlFor="tool-name"
            error={taken.includes(called) ? 'You have a tool with this name.' : undefined}
            hint="Small letters and numbers. Your AIs see it."
          >
            <TextInput
              id="tool-name"
              value={name}
              disabled={step === 'testing'}
              onChange={(e) => setName(e.target.value)}
              testId="tool-name"
            />
          </Field>
          {step === 'testing' && (
            <p className="sp-note" role="status">
              {local ? 'It is starting. The first time can take a minute.' : 'Waiting for an answer.'}
            </p>
          )}
        </div>
      )}

      {step === 'found' && result?.ok && (
        <div className="sp-stack" data-testid="tool-found">
          <p>
            {result.tools.length === 1 ? 'It can do 1 thing' : `It can do ${result.tools.length} things`}. Your AIs get
            all of them in every chat, and ask you before they use one. In a chat where you let an AI work by itself it
            may use them without asking.
          </p>
          {result.tools.length > 0 && (
            <Fold summary="See what it can do">
              <ul className="sp-tools">
                {result.tools.map((t) => (
                  <li key={t.name}>
                    <code>{t.name}</code> {t.description}
                  </li>
                ))}
              </ul>
            </Fold>
          )}
          <p className="sp-note">You can switch it off, or keep it to some projects, in the list afterwards.</p>
        </div>
      )}
      {step === 'found' && !result?.ok && (
        <div role="alert" data-testid="tool-failed">
          {result?.needsAuth ? (
            <p>Your browser opens its sign-in page. Nightport keeps only its permission, locked away.</p>
          ) : (
            <p data-testid="tool-trouble">{toolTrouble(result, tool?.url)}</p>
          )}
        </div>
      )}
      {/* Out of the alert: read out only when I open it. */}
      {step === 'found' && !result?.ok && !result?.needsAuth && result?.error && (
        <Fold summary="What the computer said" testId="tool-said">
          <pre className="sp-read">{result.error}</pre>
        </Fold>
      )}
      {problem && (
        <p className="sp-problem" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}
