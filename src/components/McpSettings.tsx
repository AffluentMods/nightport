import { useEffect, useState } from 'react';
import {
  type McpProbeResult,
  type McpServerView,
  type McpState,
  type ParsedMcpServer,
  guessTransport,
  joinCommandLine,
  mcpName,
  parseMcpJson,
  splitCommandLine,
} from '../../electron/shared/mcp';
import { api, unwrap } from '../api';
import { SettingsGroup } from './SettingsKit';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { LabSettings } from './LabSettings';
import { Menu } from './Menu';

// Settings, MCP servers: the lab first (built in), then the servers I added for Claude chats. A
// server is added from a short form or from the JSON in its instructions, tested right after, and
// turned off, edited or removed from its menu. Keys go in environment variables or headers, which
// are stored encrypted and never come back to this page: only their names do.

interface SecretRow {
  key: number;
  name: string;
  value: string;
  /** A value is already saved: left blank, it stays. */
  saved: boolean;
}

interface Draft {
  /** The server being changed, or null for a new one. */
  replacing: string | null;
  name: string;
  kind: 'command' | 'url';
  commandLine: string;
  url: string;
  urlTransport: 'http' | 'sse';
  /** Tools it marks read-only run for Codex and Gemini without a card. */
  trustReadOnly: boolean;
  secrets: SecretRow[];
  /** Names whose pasted value was a placeholder, to fill in. */
  placeholders: string[];
}

type Test = { running: true } | { running: false; result: McpProbeResult };

interface LabTools {
  loading: boolean;
  tools?: { name: string; description: string }[];
  excluded?: string[];
  error?: string;
}

let nextRow = 0;

const blank = (): Draft => ({
  replacing: null,
  name: '',
  kind: 'command',
  commandLine: '',
  url: '',
  urlTransport: 'http',
  trustReadOnly: false,
  secrets: [],
  placeholders: [],
});

const fromView = (s: McpServerView): Draft => ({
  replacing: s.name,
  name: s.name,
  kind: s.transport === 'stdio' ? 'command' : 'url',
  commandLine: s.command ? joinCommandLine([s.command, ...s.args]) : '',
  url: s.url ?? '',
  urlTransport: s.transport === 'sse' ? 'sse' : 'http',
  trustReadOnly: s.trustReadOnly,
  secrets: s.secretNames.map((name) => ({ key: ++nextRow, name, value: '', saved: true })),
  placeholders: [],
});

const fromParsed = (p: ParsedMcpServer): Draft => ({
  replacing: null,
  name: p.name,
  kind: p.transport === 'stdio' ? 'command' : 'url',
  commandLine: p.command ? joinCommandLine([p.command, ...p.args]) : '',
  url: p.url ?? '',
  urlTransport: p.transport === 'sse' ? 'sse' : 'http',
  trustReadOnly: false,
  secrets: p.secrets.map((s) => ({
    key: ++nextRow,
    name: s.name,
    value: p.placeholders.includes(s.name) ? '' : s.value,
    saved: false,
  })),
  placeholders: p.placeholders,
});

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a test found: the tools, folded, or why it failed. */
function TestResult({ test, testId }: { test: Test | undefined; testId: string }) {
  if (!test) return null;
  if (test.running)
    return (
      <p className="mcp-note" role="status" data-testid={testId}>
        Connecting. A first run through npx or uvx downloads the server, which can take a minute.
      </p>
    );
  const r = test.result;
  if (!r.ok)
    return (
      <pre className="mcp-error" role="alert" data-testid={testId}>
        {r.error}
      </pre>
    );
  if (r.tools.length === 0)
    return (
      <p className="mcp-note ok" data-testid={testId}>
        Connected, but it offers no tools.
      </p>
    );
  return (
    <details className="mcp-found" data-testid={testId}>
      <summary>
        <Icon name="check" size={13} />
        Connected: {plural(r.tools.length, 'tool')}
      </summary>
      <ToolList tools={r.tools} />
    </details>
  );
}

function ToolList({ tools }: { tools: { name: string; description: string; readOnly?: boolean }[] }) {
  return (
    <ul className="mcp-tools">
      {tools.map((t) => (
        <li key={t.name}>
          <code>{t.name}</code>
          {t.readOnly && <span className="mcp-tag">Read-only</span>}
          {t.description && <span className="mcp-tool-desc">{t.description}</span>}
        </li>
      ))}
    </ul>
  );
}

export function McpSettings({ onError }: { onError(message: string): void }) {
  const [state, setState] = useState<McpState | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Servers still to review from pasted JSON, after the one in the form. */
  const [queue, setQueue] = useState<ParsedMcpServer[]>([]);
  const [paste, setPaste] = useState<{ text: string; error: string | null } | null>(null);
  const [tests, setTests] = useState<Record<string, Test>>({});
  const [labTools, setLabTools] = useState<LabTools | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const load = () => unwrap(api.mcp.list()).then(setState).catch(report);
  useEffect(() => {
    void load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const forget = (name: string) =>
    setTests((t) => {
      const { [name]: _gone, ...rest } = t;
      return rest;
    });

  const test = (name: string) => {
    setTests((t) => ({ ...t, [name]: { running: true } }));
    unwrap(api.mcp.test({ name }))
      .then((result) => setTests((t) => ({ ...t, [name]: { running: false, result } })))
      .catch((e: unknown) => {
        forget(name);
        report(e);
      });
  };

  // On a refusal, what's saved comes back (a change shown at once is undone).
  const change = (p: Promise<McpState>) =>
    void p.then(setState).catch((e: unknown) => {
      report(e);
      void load();
    });

  const close = () => {
    setDraft(null);
    setQueue([]);
    setFormError(null);
  };

  const submit = async () => {
    if (!draft || saving) return;
    const parts = splitCommandLine(draft.commandLine);
    const name = mcpName(draft.name);
    setSaving(true);
    try {
      const next = await unwrap(
        api.mcp.save({
          server: {
            name: name || draft.name.trim(),
            transport: draft.kind === 'command' ? 'stdio' : draft.urlTransport,
            command: draft.kind === 'command' ? (parts[0] ?? '') : null,
            args: draft.kind === 'command' ? parts.slice(1) : [],
            url: draft.kind === 'url' ? draft.url.trim() : null,
            trustReadOnly: draft.trustReadOnly,
            secrets: draft.secrets
              .filter((s) => s.name.trim() || s.value)
              .map((s) => ({ name: s.name.trim(), value: s.saved && !s.value ? null : s.value })),
          },
          replacing: draft.replacing,
        }),
      );
      setState(next);
      if (draft.replacing) forget(draft.replacing);
      const [head, ...rest] = queue;
      setQueue(rest);
      setDraft(head ? fromParsed(head) : null);
      setFormError(null);
      // Right away: does it start, and what does it offer?
      test(name);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (s: McpServerView) => {
    if (
      !(await confirmDialog({
        title: `Remove ${s.name}?`,
        body: 'Claude chats lose its tools at once, and the values saved for it are deleted.',
        confirm: 'Remove server',
        danger: true,
      }))
    )
      return;
    forget(s.name);
    change(unwrap(api.mcp.remove({ name: s.name })));
  };

  const readPaste = () => {
    if (!paste) return;
    const r = parseMcpJson(paste.text);
    const [first, ...rest] = r.servers;
    if (r.error || !first) {
      setPaste({ ...paste, error: r.error ?? 'No server found in it.' });
      return;
    }
    setPaste(null);
    setQueue(rest);
    setDraft(fromParsed(first));
    setFormError(null);
  };

  const showLabTools = () => {
    setLabTools({ loading: true });
    unwrap(api.mcp.labTools())
      .then((r) => setLabTools({ loading: false, tools: r.tools, excluded: r.excluded }))
      .catch((e: unknown) => setLabTools({ loading: false, error: e instanceof Error ? e.message : String(e) }));
  };

  const edit = (d: Partial<Draft>) => setDraft((cur) => (cur ? { ...cur, ...d } : cur));
  const editSecret = (key: number, d: Partial<SecretRow>) =>
    setDraft((cur) => (cur ? { ...cur, secrets: cur.secrets.map((s) => (s.key === key ? { ...s, ...d } : s)) } : cur));

  const savedAs = draft ? mcpName(draft.name) : '';
  const valuesWord = draft?.kind === 'url' ? 'header' : 'variable';
  const unfilled = draft ? draft.secrets.filter((s) => draft.placeholders.includes(s.name) && !s.value) : [];

  return (
    <SettingsGroup
      title="MCP servers"
      id="mcp-servers"
      description="Tools from other programs and services. Claude asks before it uses one, unless you allow it for the chat."
      bare
      actions={
        !draft &&
        !paste && (
          <>
            <button
              type="button"
              className="small"
              onClick={() => {
                setFormError(null);
                setDraft(blank());
              }}
              data-testid="mcp-add"
            >
              <Icon name="plus" size={14} />
              Add a server
            </button>
            <button
              type="button"
              className="secondary small"
              onClick={() => setPaste({ text: '', error: null })}
              data-testid="mcp-paste"
            >
              Paste JSON
            </button>
          </>
        )
      }
    >
      {state ? (
        <div className="panel mcp-list" data-testid="mcp-servers">
          <div className="mcp-row" data-testid="mcp-lab">
            <div className="mcp-main">
              <div className="mcp-title">
                <strong>Lab AI</strong>
                <span className="mcp-tag">Built in</span>
                {state.lab.forClaude && (
                  <span className="mcp-tag" data-testid="lab-claude-tag">
                    In Claude chats
                  </span>
                )}
              </div>
              <div className="mcp-detail">The homelab's read-only tools, over MCP</div>
              <div className="mcp-choice" id="lab-for-claude">
                <label className="check mcp-check">
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    checked={state.lab.forClaude}
                    onChange={(e) => {
                      // Shown at once; the saved state comes back right after.
                      const enabled = e.target.checked;
                      setState((cur) => (cur ? { ...cur, lab: { ...cur.lab, forClaude: enabled } } : cur));
                      change(unwrap(api.mcp.setLabForClaude({ enabled })));
                    }}
                    data-testid="lab-for-claude"
                  />
                  <span>
                    <strong>Use the lab in Claude chats</strong>
                    <span className="field-hint">
                      {' '}
                      Claude asks before each run, and what the lab sends back is marked as untrusted data. Open chats
                      get it right away.
                    </span>
                  </span>
                </label>
              </div>
              <p className="mcp-text">
                Your homelab's read-only tools. Type <code>/lab</code> in any chat to list them, or{' '}
                <code>/lab tool_name {'{"argument": "value"}'}</code> to run one. Your local model uses them when you
                ask it about your servers. Without an app key, the lab asks you to sign in through your browser.
              </p>
              <LabSettings saved={state.lab.appKey} onChanged={() => void load()} onError={onError} />
              {labTools?.loading && (
                <p className="mcp-note" role="status">
                  {state.lab.appKey ? 'Asking the lab...' : 'Asking the lab. Sign in in your browser if it asks.'}
                </p>
              )}
              {labTools?.error && (
                <pre className="mcp-error" role="alert" data-testid="lab-tools-error">
                  {labTools.error}
                </pre>
              )}
              {labTools?.tools && (
                <details className="mcp-found" open data-testid="lab-tools">
                  <summary>
                    <Icon name="check" size={13} />
                    {plural(labTools.tools.length, 'read-only tool')}
                    {labTools.excluded?.length ? `, ${labTools.excluded.length} left out (not marked read-only)` : ''}
                  </summary>
                  <ToolList tools={labTools.tools} />
                </details>
              )}
            </div>
            <div className="mcp-actions">
              <button
                type="button"
                className="secondary small"
                disabled={labTools?.loading}
                onClick={showLabTools}
                data-testid="lab-show-tools"
              >
                Show tools
              </button>
            </div>
          </div>

          {state.servers.map((s) => (
            <div key={s.name} className={`mcp-row${s.enabled ? '' : ' mcp-off'}`} data-testid={`mcp-server-${s.name}`}>
              <div className="mcp-main">
                <div className="mcp-title">
                  <strong>{s.name}</strong>
                  {!s.enabled && <span className="mcp-tag">Off</span>}
                  {s.transport === 'sse' && <span className="mcp-tag">SSE</span>}
                </div>
                <div className="mcp-detail mono">
                  {s.transport === 'stdio' ? joinCommandLine([s.command ?? '', ...s.args]) : s.url}
                </div>
                {s.secretNames.length > 0 && (
                  <div className="mcp-detail">Keeps {s.secretNames.join(', ')} encrypted.</div>
                )}
                <TestResult test={tests[s.name]} testId={`mcp-test-result-${s.name}`} />
              </div>
              <div className="mcp-actions">
                <button
                  type="button"
                  className="secondary small"
                  disabled={tests[s.name]?.running}
                  onClick={() => test(s.name)}
                  data-testid={`mcp-test-${s.name}`}
                >
                  {tests[s.name]?.running ? 'Testing...' : 'Test'}
                </button>
                <Menu
                  label={`More for ${s.name}`}
                  testId={`mcp-menu-${s.name}`}
                  items={[
                    {
                      id: 'edit',
                      label: 'Edit',
                      icon: 'pencil',
                      testId: 'mcp-edit',
                      run: () => {
                        setPaste(null);
                        setQueue([]);
                        setFormError(null);
                        setDraft(fromView(s));
                      },
                    },
                    {
                      id: 'toggle',
                      label: s.enabled ? 'Turn off' : 'Turn on',
                      icon: s.enabled ? 'pause' : 'play',
                      testId: 'mcp-toggle',
                      run: () => change(unwrap(api.mcp.setEnabled({ name: s.name, enabled: !s.enabled }))),
                    },
                    {
                      id: 'remove',
                      label: 'Remove',
                      icon: 'trash',
                      danger: true,
                      separatorBefore: true,
                      testId: 'mcp-remove',
                      run: () => void remove(s),
                    },
                  ]}
                />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">Loading...</p>
      )}

      {paste && (
        <div className="panel mcp-form" data-testid="mcp-paste-form">
          <label className="mcp-field" htmlFor="mcp-paste-text">
            Paste the JSON from the server's instructions
            <span className="field-hint">
              The block with "mcpServers" in it. Each server opens in the form for you to check before it's added.
            </span>
          </label>
          <textarea
            id="mcp-paste-text"
            className="mono"
            rows={8}
            spellCheck={false}
            value={paste.text}
            placeholder={'{\n  "mcpServers": {\n    "github": { "command": "npx", "args": ["-y", "..."] }\n  }\n}'}
            onChange={(e) => setPaste({ text: e.target.value, error: null })}
            data-testid="mcp-paste-text"
          />
          {paste.error && (
            <p className="mcp-form-error" role="alert" data-testid="mcp-paste-error">
              {paste.error}
            </p>
          )}
          <div className="mcp-form-actions">
            <button type="button" disabled={!paste.text.trim()} onClick={readPaste} data-testid="mcp-paste-read">
              Fill in the form
            </button>
            <button type="button" className="secondary" onClick={() => setPaste(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {draft && (
        <form
          className="panel mcp-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          data-testid="mcp-form"
        >
          <h3>{draft.replacing ? `Edit ${draft.replacing}` : 'Add a server'}</h3>
          <label className="mcp-field">
            Name
            <input
              className="text-input"
              value={draft.name}
              maxLength={60}
              placeholder="github"
              spellCheck={false}
              onChange={(e) => edit({ name: e.target.value })}
              data-testid="mcp-name"
            />
            <span className="field-hint">
              {savedAs && savedAs !== draft.name.trim()
                ? `Saved as ${savedAs}.`
                : "Lowercase letters, digits and _. Claude's tools from it are named after it."}
            </span>
          </label>

          <fieldset className="mcp-kind">
            <legend>How it runs</legend>
            <label className="check">
              <input
                type="radio"
                name="mcp-kind"
                checked={draft.kind === 'command'}
                onChange={() => edit({ kind: 'command' })}
                data-testid="mcp-kind-command"
              />
              A program on this PC
            </label>
            <label className="check">
              <input
                type="radio"
                name="mcp-kind"
                checked={draft.kind === 'url'}
                onChange={() => edit({ kind: 'url' })}
                data-testid="mcp-kind-url"
              />
              A web address
            </label>
          </fieldset>

          {draft.kind === 'command' ? (
            <label className="mcp-field">
              Command
              <input
                className="text-input mono"
                value={draft.commandLine}
                placeholder="npx -y @modelcontextprotocol/server-github"
                spellCheck={false}
                onChange={(e) => edit({ commandLine: e.target.value })}
                data-testid="mcp-command"
              />
              <span className="field-hint">The program and its arguments, as you would type them in a terminal.</span>
            </label>
          ) : (
            <div className="mcp-url-row">
              <label className="mcp-field">
                Address
                <input
                  className="text-input mono"
                  value={draft.url}
                  placeholder="https://mcp.example.com/mcp"
                  spellCheck={false}
                  onChange={(e) => edit({ url: e.target.value, urlTransport: guessTransport(e.target.value) })}
                  data-testid="mcp-url"
                />
              </label>
              <label className="mcp-field">
                Speaks
                <select
                  value={draft.urlTransport}
                  onChange={(e) => edit({ urlTransport: e.target.value as 'http' | 'sse' })}
                  data-testid="mcp-url-transport"
                >
                  <option value="http">Streamable HTTP</option>
                  <option value="sse">SSE (older servers)</option>
                </select>
              </label>
            </div>
          )}

          <div className="mcp-field">
            <span>{draft.kind === 'command' ? 'Environment variables' : 'Headers'}</span>
            <span className="field-hint">
              Kept encrypted, and never shown again. Put keys here, not in the{' '}
              {draft.kind === 'command' ? 'command' : 'address'}.
            </span>
            {draft.secrets.map((s, i) => (
              <div key={s.key} className="mcp-secret-row">
                <input
                  className="text-input mono"
                  value={s.name}
                  placeholder={draft.kind === 'command' ? 'GITHUB_TOKEN' : 'Authorization'}
                  spellCheck={false}
                  aria-label={`${valuesWord === 'header' ? 'Header' : 'Variable'} ${i + 1} name`}
                  onChange={(e) => editSecret(s.key, { name: e.target.value })}
                  data-testid={`mcp-secret-name-${i}`}
                />
                <input
                  className="text-input"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={s.value}
                  placeholder={s.saved ? 'Saved. Type to replace it.' : 'Value'}
                  aria-label={`${valuesWord === 'header' ? 'Header' : 'Variable'} ${i + 1} value`}
                  aria-invalid={draft.placeholders.includes(s.name) && !s.value ? true : undefined}
                  onChange={(e) => editSecret(s.key, { value: e.target.value })}
                  data-testid={`mcp-secret-value-${i}`}
                />
                <button
                  type="button"
                  className="ghost small"
                  aria-label={`Remove ${s.name || `${valuesWord} ${i + 1}`}`}
                  onClick={() => edit({ secrets: draft.secrets.filter((x) => x.key !== s.key) })}
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="ghost small"
                onClick={() =>
                  edit({ secrets: [...draft.secrets, { key: ++nextRow, name: '', value: '', saved: false }] })
                }
                data-testid="mcp-secret-add"
              >
                <Icon name="plus" size={13} />
                Add a {valuesWord}
              </button>
            </div>
            {unfilled.length > 0 && (
              <p className="mcp-form-error" data-testid="mcp-placeholders">
                Fill in {unfilled.map((s) => s.name).join(', ')}: the pasted value was a placeholder.
              </p>
            )}
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={draft.trustReadOnly}
              onChange={(e) => edit({ trustReadOnly: e.target.checked })}
              data-testid="mcp-trust-readonly"
            />
            <span>
              Trust its read-only labels
              <span className="field-hint">
                {' '}
                Codex and Gemini run the tools it marks read-only without asking. The server labels its own tools, so
                turn this on only for a server you trust. Off, every tool asks on a card.
              </span>
            </span>
          </label>

          {formError && (
            <p className="mcp-form-error" role="alert" data-testid="mcp-form-error">
              {formError}
            </p>
          )}
          <div className="mcp-form-actions">
            <button type="submit" disabled={saving} data-testid="mcp-save">
              {draft.replacing ? 'Save changes' : 'Add server'}
            </button>
            <button type="button" className="secondary" onClick={close} data-testid="mcp-cancel">
              Cancel
            </button>
            {queue.length > 0 && (
              <span className="field-hint" data-testid="mcp-queue">
                Then {plural(queue.length, 'more server')} from the JSON: {queue.map((q) => q.name).join(', ')}.
              </span>
            )}
          </div>
        </form>
      )}
    </SettingsGroup>
  );
}
