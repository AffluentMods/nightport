import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  type McpProbeResult,
  type McpServerInput,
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
import { useRedactor } from '../recording';
import { Icon } from './Icon';
import { EXAMPLES_CHECKED, authLabel, type McpRegistryEntry, type ToolServerExample } from './toolServerExamples';
import { Select } from './Select';
import { ToolTrouble } from './ToolTrouble';

// Add or edit a tool server, top to bottom in one dialog: what its page gives me (setup text, a
// command or a web address), its key, a test, and which chats may use it. Nothing is saved until
// the last button. Keys are typed here once, kept encrypted by the main process and never come
// back: an edit shows only their names.

interface SecretRow {
  key: number;
  name: string;
  value: string;
  /** A value is already saved: left blank, it stays. */
  saved: boolean;
}

export interface ToolServerDraft {
  /** The server being changed, or null for a new one. */
  replacing: string | null;
  /** A ready-made example this started from. */
  example: ToolServerExample | null;
  /** True when this draft started from an unverified public MCP Registry entry. */
  fromRegistry: boolean;
  /** True when a browser OAuth sign-in token is already saved for this server. */
  oauthSignedIn: boolean;
  /** Which of the three ways in is showing. */
  way: 'paste' | 'command' | 'url';
  pasteText: string;
  name: string;
  kind: 'command' | 'url';
  commandLine: string;
  url: string;
  urlTransport: 'http' | 'sse';
  trustReadOnly: boolean;
  secrets: SecretRow[];
  /** Names whose pasted value was a placeholder, to fill in. */
  placeholders: string[];
  /** Every chat, or only chats in the ticked projects. */
  scope: 'all' | 'projects';
  projectIds: number[];
}

let nextRow = 0;

export const blankDraft = (): ToolServerDraft => ({
  replacing: null,
  example: null,
  fromRegistry: false,
  oauthSignedIn: false,
  way: 'paste',
  pasteText: '',
  name: '',
  kind: 'command',
  commandLine: '',
  url: '',
  urlTransport: 'http',
  trustReadOnly: false,
  secrets: [],
  placeholders: [],
  scope: 'all',
  projectIds: [],
});

export const draftFromView = (s: McpServerView): ToolServerDraft => ({
  ...blankDraft(),
  replacing: s.name,
  oauthSignedIn: Boolean(s.oauthSignedIn),
  way: s.transport === 'stdio' ? 'command' : 'url',
  name: s.name,
  kind: s.transport === 'stdio' ? 'command' : 'url',
  commandLine: s.command ? joinCommandLine([s.command, ...s.args]) : '',
  url: s.url ?? '',
  urlTransport: s.transport === 'sse' ? 'sse' : 'http',
  trustReadOnly: s.trustReadOnly,
  secrets: s.secretNames.map((name) => ({ key: ++nextRow, name, value: '', saved: true })),
  scope: s.projectIds === null ? 'all' : 'projects',
  projectIds: s.projectIds ?? [],
});

/** What a parsed server puts in the form. Values already typed for the same names are kept. */
function fill(d: ToolServerDraft, p: ParsedMcpServer): ToolServerDraft {
  const typed = new Map(d.secrets.filter((s) => s.value).map((s) => [s.name, s.value]));
  return {
    ...d,
    name: p.name || d.name,
    kind: p.transport === 'stdio' ? 'command' : 'url',
    commandLine: p.command ? joinCommandLine([p.command, ...p.args]) : '',
    url: p.url ?? '',
    urlTransport: p.transport === 'sse' ? 'sse' : 'http',
    secrets: p.secrets.map((s) => ({
      key: ++nextRow,
      name: s.name,
      value: p.placeholders.includes(s.name) ? (typed.get(s.name) ?? '') : s.value,
      saved: false,
    })),
    placeholders: p.placeholders,
  };
}

export const draftFromParsed = (p: ParsedMcpServer): ToolServerDraft =>
  fill({ ...blankDraft(), way: p.transport === 'stdio' ? 'command' : 'url' }, p);

/** Setup text someone else filled in (the assistant), for me to check: pasted, and for these projects. */
export function draftFromSetupText(setup: string, projectIds: number[]): ToolServerDraft {
  const first = parseMcpJson(setup).servers[0];
  const d: ToolServerDraft = {
    ...blankDraft(),
    pasteText: setup,
    scope: projectIds.length ? 'projects' : 'all',
    projectIds,
  };
  return first ? fill(d, first) : d;
}

export function draftFromExample(example: ToolServerExample): ToolServerDraft {
  const first = parseMcpJson(example.setupText).servers[0];
  const d = { ...blankDraft(), example, pasteText: example.setupText };
  return first ? fill(d, first) : d;
}

export function draftFromRegistry(entry: McpRegistryEntry): ToolServerDraft {
  const first = parseMcpJson(entry.setupText).servers[0];
  const d = {
    ...blankDraft(),
    fromRegistry: true,
    pasteText: entry.setupText,
    way: entry.transport === 'stdio' ? ('command' as const) : ('url' as const),
  };
  return first ? fill(d, first) : d;
}

const toInput = (d: ToolServerDraft): McpServerInput => {
  const parts = splitCommandLine(d.commandLine);
  return {
    name: mcpName(d.name) || d.name.trim(),
    transport: d.kind === 'command' ? 'stdio' : d.urlTransport,
    command: d.kind === 'command' ? (parts[0] ?? '') : null,
    args: d.kind === 'command' ? parts.slice(1) : [],
    url: d.kind === 'url' ? d.url.trim() : null,
    trustReadOnly: d.trustReadOnly,
    secrets: d.secrets
      .filter((s) => s.name.trim() || s.value)
      .map((s) => ({ name: s.name.trim(), value: s.saved && !s.value ? null : s.value })),
    projectIds: d.scope === 'all' ? null : d.projectIds,
  };
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Test = { state: 'idle' } | { state: 'running' } | { state: 'done'; result: McpProbeResult };

export function ToolServerDialog({
  start,
  projects,
  queued,
  onSaved,
  onClose,
}: {
  start: ToolServerDraft;
  projects: { id: number; name: string }[];
  /** Servers from the same setup text that open after this one. */
  queued: string[];
  /** Saved: the new list, the saved name, a test that already passed, and more servers from the text. */
  onSaved(state: McpState, name: string, tested: McpProbeResult | null, more: ParsedMcpServer[]): void;
  onClose(): void;
}) {
  const id = useId();
  const rec = useRedactor();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [d, setD] = useState(start);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [more, setMore] = useState<ParsedMcpServer[]>([]);
  const [test, setTest] = useState<Test>({ state: 'idle' });
  const [oauthBusy, setOauthBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Counts changes, so a test that comes back after one is dropped. */
  const version = useRef(0);

  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  // Any change makes an earlier test out of date.
  const edit = (change: Partial<ToolServerDraft>) => {
    version.current++;
    setD((cur) => ({ ...cur, ...change }));
    setTest({ state: 'idle' });
    setError(null);
  };
  const editSecret = (key: number, change: Partial<SecretRow>) =>
    edit({ secrets: d.secrets.map((s) => (s.key === key ? { ...s, ...change } : s)) });

  const readPaste = (text: string) => {
    version.current++;
    setTest({ state: 'idle' });
    setError(null);
    if (!text.trim()) {
      setPasteError(null);
      setMore([]);
      setD((cur) => ({ ...cur, pasteText: text }));
      return;
    }
    const r = parseMcpJson(text);
    const [first, ...rest] = r.servers;
    if (r.error || !first) {
      setPasteError(r.error ?? 'No server found in it.');
      setMore([]);
      setD((cur) => ({ ...cur, pasteText: text }));
      return;
    }
    setPasteError(null);
    setMore(rest);
    setD((cur) => fill({ ...cur, pasteText: text }, first));
  };

  const runTest = () => {
    const mine = ++version.current;
    setTest({ state: 'running' });
    setError(null);
    unwrap(api.mcp.probe({ server: toInput(d), replacing: d.replacing }))
      .then((result) => {
        if (version.current === mine) setTest({ state: 'done', result });
      })
      .catch((e: unknown) => {
        if (version.current !== mine) return;
        setTest({
          state: 'done',
          result: { ok: false, tools: [], error: e instanceof Error ? e.message : String(e) },
        });
      });
  };

  const runOAuthSignIn = async () => {
    if (oauthBusy || saving) return;
    const mine = ++version.current;
    setOauthBusy(true);
    setError(null);
    setTest({ state: 'running' });
    try {
      const res = await unwrap(api.mcp.oauthSignIn({ server: toInput(d), replacing: d.replacing, save: false }));
      if (version.current !== mine) return;
      setD((cur) => ({ ...cur, oauthSignedIn: true }));
      setTest({ state: 'done', result: res.probe });
    } catch (e) {
      if (version.current !== mine) return;
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      setTest({ state: 'done', result: { ok: false, tools: [], error: msg, needsAuth: true } });
    } finally {
      setOauthBusy(false);
    }
  };

  const runOAuthSignOut = async () => {
    if (!d.replacing || oauthBusy || saving) return;
    setOauthBusy(true);
    setError(null);
    try {
      await unwrap(api.mcp.oauthSignOut({ name: d.replacing }));
      setD((cur) => ({ ...cur, oauthSignedIn: false }));
      setTest({ state: 'idle' });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setOauthBusy(false);
    }
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const input = toInput(d);
      const state = await unwrap(api.mcp.save({ server: input, replacing: d.replacing }));
      onSaved(state, input.name, test.state === 'done' && test.result.ok ? test.result : null, more);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const savedAs = mcpName(d.name);
  const what = d.example?.title ?? (d.replacing ? d.replacing : 'a tool server');
  const valueWord = d.kind === 'url' ? 'header' : 'key';
  const unfilled = d.secrets.filter((s) => d.placeholders.includes(s.name) && !s.value);
  const parsedOk = d.way === 'paste' && d.pasteText.trim() !== '' && !pasteError;
  const known = new Set(projects.map((p) => p.id));
  const ways = [
    {
      way: 'paste' as const,
      icon: 'paperclip' as const,
      title: 'Setup text',
      help: 'A block that starts with { "mcpServers". Most pages have one.',
    },
    {
      way: 'command' as const,
      icon: 'terminal' as const,
      title: 'A command',
      help: 'Something to run, like npx or uvx and a name.',
    },
    {
      way: 'url' as const,
      icon: 'external' as const,
      title: 'A web address',
      help: 'A link that starts with https://',
    },
  ];

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog ts-dialog"
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
      data-testid="mcp-dialog"
    >
      <form
        className="modal-card ts-card"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        data-testid="mcp-form"
      >
        <header className="modal-head">
          <div>
            <h2 id={`${id}-title`}>{d.replacing ? `Edit ${d.replacing}` : `Add ${what}`}</h2>
            <p className="muted">
              Four short steps. Nothing is saved until you press {d.replacing ? 'Save changes' : 'Add server'}.
            </p>
          </div>
          <button
            type="button"
            className="ghost small icon-only"
            aria-label="Close"
            disabled={saving}
            onClick={onClose}
            data-testid="mcp-dialog-close"
          >
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="ts-body">
          {d.example && (
            <div className="ts-caps" data-testid="mcp-example-caps">
              <div className="ts-caps-head">
                <strong>About {d.example.title}</strong>
                <span className="ts-badge">{d.example.maintainer === 'official' ? 'Official' : 'Community'}</span>
                <span className="ts-badge">{authLabel(d.example.auth)}</span>
              </div>
              <div className="ts-caps-cols">
                <div>
                  <span className="ts-caps-label">What it can do</span>
                  <ul>
                    {d.example.canDo.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <span className="ts-caps-label">Limits and what it cannot do</span>
                  <ul>
                    {d.example.cannotDo.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
          {d.fromRegistry && (
            <p className="ts-keynote" data-testid="mcp-registry-warning">
              <Icon name="shield" size={14} />
              <span>
                This came from the public MCP Registry and is not reviewed by Nightport. Check the command or web
                address below before testing or adding it.
              </span>
            </p>
          )}
          <h3 className="ts-step">1. What does its page give you?</h3>
          <div className="ts-ways" role="radiogroup" aria-label="How to add it">
            {ways.map((w) => (
              <label key={w.way} className="ts-way">
                <input
                  type="radio"
                  name={`${id}-way`}
                  checked={d.way === w.way}
                  onChange={() => edit({ way: w.way, ...(w.way === 'paste' ? {} : { kind: w.way }) })}
                  data-testid={`mcp-way-${w.way}`}
                />
                <strong>
                  <Icon name={w.icon} size={14} />
                  {w.title}
                </strong>
                <span>{w.help}</span>
              </label>
            ))}
          </div>

          {d.way === 'paste' && (
            <div className="ts-field">
              <label htmlFor={`${id}-paste`}>Paste it here as it is</label>
              <textarea
                id={`${id}-paste`}
                className="mono"
                rows={7}
                spellCheck={false}
                value={d.pasteText}
                placeholder={
                  '{\n  "mcpServers": {\n    "its-name": { "command": "npx", "args": ["-y", "..."] }\n  }\n}'
                }
                aria-invalid={pasteError ? true : undefined}
                aria-describedby={`${id}-paste-help`}
                onChange={(e) => readPaste(e.target.value)}
                data-testid="mcp-paste-text"
              />
              <span className="ts-help" id={`${id}-paste-help`}>
                {d.example ? (
                  <>
                    Checked on {EXAMPLES_CHECKED}. Needs: {d.example.needs}.{' '}
                    <button
                      type="button"
                      className="ts-link"
                      onClick={() => window.open(d.example!.setupUrl, '_blank')}
                      data-testid="mcp-example-link"
                    >
                      Open {d.example.setupSite}
                    </button>
                    {d.example.auth === 'oauth'
                      ? ' to check its docs, then click Sign in in browser below.'
                      : d.example.auth === 'api_key'
                        ? ' to check it, and to get your key.'
                        : ' to check its docs.'}
                  </>
                ) : (
                  "Find it on the server's own site, on its page about MCP or AI tools. Copy the whole block, braces included."
                )}
              </span>
              {pasteError && (
                <p className="ts-error" role="alert" data-testid="mcp-paste-error">
                  {pasteError}
                </p>
              )}
              {parsedOk && (
                <p className="ts-read" data-testid="mcp-read">
                  <span>Read from it:</span>
                  <span>
                    Name <strong>{savedAs || 'none yet'}</strong>
                  </span>
                  <span>
                    Runs <strong>{d.kind === 'command' ? 'a program on this computer' : 'at a web address'}</strong>
                  </span>
                  <span>
                    Needs <strong>{d.secrets.length ? plural(d.secrets.length, valueWord) : `no ${valueWord}`}</strong>
                  </span>
                </p>
              )}
              {more.length > 0 && (
                <p className="ts-help" data-testid="mcp-more">
                  It has {plural(more.length + 1, 'server')}. This adds {savedAs} first; then{' '}
                  {more.map((m) => m.name).join(', ')}, one after another.
                </p>
              )}
            </div>
          )}

          {d.way === 'command' && (
            <div className="ts-field">
              <label htmlFor={`${id}-command`}>The command its page says to run</label>
              <input
                id={`${id}-command`}
                className="text-input mono"
                value={d.commandLine}
                placeholder="npx -y @scope/its-server"
                spellCheck={false}
                aria-describedby={`${id}-command-help`}
                onChange={(e) => edit({ commandLine: e.target.value })}
                data-testid="mcp-command"
              />
              <span className="ts-help" id={`${id}-command-help`}>
                The program and its arguments, as you would type them in a terminal. Nightport starts it for a chat and
                stops it after. Put keys in step 2, not here.
              </span>
            </div>
          )}

          {d.way === 'url' && (
            <div className="ts-url">
              <div className="ts-field">
                <label htmlFor={`${id}-url`}>Its web address</label>
                <input
                  id={`${id}-url`}
                  className="text-input mono"
                  value={d.url}
                  placeholder="https://mcp.example.com/mcp"
                  spellCheck={false}
                  aria-describedby={`${id}-url-help`}
                  onChange={(e) => edit({ url: e.target.value, urlTransport: guessTransport(e.target.value) })}
                  data-testid="mcp-url"
                />
                <span className="ts-help" id={`${id}-url-help`}>
                  Use https:// for anything that isn't on this computer.
                </span>
              </div>
              <div className="ts-field">
                <label htmlFor={`${id}-speaks`}>Kind</label>
                <Select
                  id={`${id}-speaks`}
                  value={d.urlTransport}
                  onChange={(e) => edit({ urlTransport: e.target.value as 'http' | 'sse' })}
                  data-testid="mcp-url-transport"
                >
                  <option value="http">Standard</option>
                  <option value="sse">SSE (older servers)</option>
                </Select>
              </div>
            </div>
          )}

          <div className="ts-field">
            <label htmlFor={`${id}-name`}>Name</label>
            <input
              id={`${id}-name`}
              className="text-input"
              value={d.name}
              maxLength={60}
              placeholder="For example: weather"
              spellCheck={false}
              aria-describedby={`${id}-name-help`}
              onChange={(e) => edit({ name: e.target.value })}
              data-testid="mcp-name"
            />
            <span className="ts-help" id={`${id}-name-help`}>
              {savedAs && savedAs !== d.name.trim()
                ? `Saved as ${savedAs}.`
                : 'What you call it. Lowercase letters, digits and _. Its tools are named after it.'}
            </span>
          </div>

          <h3 className="ts-step">2. Its {d.kind === 'url' ? 'sign-in' : 'key'}</h3>
          <div className="ts-keybox">
            {d.kind === 'url' && (
              <div className="ts-oauth-row" data-testid="mcp-oauth-row">
                <div className="ts-oauth-text">
                  <strong>{d.oauthSignedIn ? 'Signed in through your browser' : 'Browser sign-in (OAuth)'}</strong>
                  <span className="ts-help">
                    {d.oauthSignedIn
                      ? 'Your sign-in token is saved encrypted on this computer and shared across Claude, ChatGPT and Gemini.'
                      : 'Many hosted servers (Tripo3D, ElevenLabs, Cloudflare, Linear, Notion) sign in through your browser with no API key to copy.'}
                  </span>
                </div>
                <div className="ts-oauth-actions">
                  <button
                    type="button"
                    className={d.example?.auth === 'oauth' && !d.oauthSignedIn ? 'small' : 'secondary small'}
                    disabled={oauthBusy || saving || !d.url.trim()}
                    onClick={() => void runOAuthSignIn()}
                    data-testid="mcp-oauth-signin"
                  >
                    <Icon name="external" size={13} />
                    {oauthBusy ? 'Waiting for browser...' : d.oauthSignedIn ? 'Sign in again' : 'Sign in in browser'}
                  </button>
                  {d.oauthSignedIn && d.replacing && (
                    <button
                      type="button"
                      className="ghost small"
                      disabled={oauthBusy || saving}
                      onClick={() => void runOAuthSignOut()}
                      data-testid="mcp-oauth-signout"
                    >
                      Sign out
                    </button>
                  )}
                </div>
              </div>
            )}
            {d.secrets.length === 0 && (
              <p className="ts-keynone" data-testid="mcp-no-secrets">
                {d.example?.keyElsewhere
                  ? d.example.keyElsewhere
                  : d.kind === 'url'
                    ? 'No custom header yet. Use browser sign-in above, or add a header if the service gives you an API key.'
                    : 'No key yet. Add one if its page lists a key, or another value under "env".'}
              </p>
            )}
            {d.secrets.map((s, i) => (
              <div key={s.key} className="ts-secret">
                <input
                  className="text-input mono"
                  value={s.name}
                  placeholder={d.kind === 'command' ? 'SERVICE_API_KEY' : 'Authorization'}
                  spellCheck={false}
                  aria-label={`${d.kind === 'url' ? 'Header' : 'Key'} ${i + 1}: its name, as the page writes it`}
                  onChange={(e) => editSecret(s.key, { name: e.target.value })}
                  data-testid={`mcp-secret-name-${i}`}
                />
                <input
                  className="text-input"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={s.value}
                  placeholder={s.saved ? 'Saved. Type to replace it.' : 'Paste the key'}
                  aria-label={`${d.kind === 'url' ? 'Header' : 'Key'} ${i + 1}: its value`}
                  aria-invalid={error && d.placeholders.includes(s.name) && !s.value ? true : undefined}
                  onChange={(e) => editSecret(s.key, { value: e.target.value })}
                  data-testid={`mcp-secret-value-${i}`}
                />
                <button
                  type="button"
                  className="ghost small icon-only"
                  aria-label={`Remove ${s.name || `${valueWord} ${i + 1}`}`}
                  onClick={() => edit({ secrets: d.secrets.filter((x) => x.key !== s.key) })}
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="secondary small"
                onClick={() => edit({ secrets: [...d.secrets, { key: ++nextRow, name: '', value: '', saved: false }] })}
                data-testid="mcp-secret-add"
              >
                <Icon name="plus" size={13} />
                Add a {valueWord}
              </button>
            </div>
            {unfilled.length > 0 && (
              <p className="ts-help" data-testid="mcp-placeholders">
                Fill in {unfilled.map((s) => s.name).join(', ')}: the setup text only has a placeholder there.
              </p>
            )}
            <p className="ts-keynote">
              <Icon name="shield" size={14} />
              <span>
                A key lets the server use your account with that service, so it can spend your credits there. It is kept
                encrypted on this computer and never shown again. It goes only to this server when it starts, never into
                a chat or a log.
              </span>
            </p>
          </div>

          <h3 className="ts-step">3. Check it works</h3>
          <div className="ts-test">
            <button
              type="button"
              className="secondary"
              disabled={test.state === 'running' || saving}
              onClick={runTest}
              data-testid="mcp-probe"
            >
              <Icon name="plug" size={14} />
              {test.state === 'running' ? 'Testing...' : 'Test the server'}
            </button>
            <span
              className={`ts-result${test.state === 'done' ? (test.result.ok ? ' ok' : ' bad') : ''}`}
              role="status"
              data-testid="mcp-probe-state"
            >
              {test.state === 'idle' && 'Not tested yet. You can add it without testing.'}
              {test.state === 'running' &&
                'Starting it. A first run through npx or uvx downloads the server, which can take a minute.'}
              {test.state === 'done' &&
                (test.result.ok
                  ? test.result.tools.length
                    ? `It works. It offers ${plural(test.result.tools.length, 'tool')}.`
                    : 'It started, but it offers no tools.'
                  : "It didn't work.")}
            </span>
          </div>
          {test.state === 'done' && !test.result.ok && (
            <>
              <ToolTrouble result={test.result} url={d.kind === 'url' ? d.url : null} testId="mcp-probe-error" />
              {test.result.needsAuth && d.kind === 'url' && (
                <div>
                  <button
                    type="button"
                    className="small"
                    disabled={oauthBusy || saving}
                    onClick={() => void runOAuthSignIn()}
                    data-testid="mcp-probe-oauth"
                  >
                    <Icon name="external" size={13} />
                    {oauthBusy ? 'Waiting for browser...' : 'Sign in in browser now'}
                  </button>
                </div>
              )}
            </>
          )}
          {test.state === 'done' && test.result.ok && test.result.tools.length > 0 && (
            <details className="mcp-found" data-testid="mcp-probe-tools">
              <summary>
                <Icon name="check" size={13} />
                See its {plural(test.result.tools.length, 'tool')}
              </summary>
              <ul className="mcp-tools">
                {test.result.tools.map((t) => (
                  <li key={t.name}>
                    <code>{t.name}</code>
                    {t.readOnly && <span className="mcp-tag">Read-only</span>}
                    {t.description && <span className="mcp-tool-desc">{t.description}</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <h3 className="ts-step">4. Which chats can use it</h3>
          <div role="radiogroup" aria-label="Which chats can use it">
            <label className="ts-radio">
              <input
                type="radio"
                name={`${id}-scope`}
                checked={d.scope === 'all'}
                onChange={() => edit({ scope: 'all' })}
                data-testid="mcp-scope-all"
              />
              <span>
                All chats
                <small>
                  Claude, ChatGPT and Gemini chats in every project. ChatGPT and Gemini reach it through Nightport, so
                  the key stays here.
                </small>
              </span>
            </label>
            <label className="ts-radio">
              <input
                type="radio"
                name={`${id}-scope`}
                checked={d.scope === 'projects'}
                disabled={projects.length === 0}
                onChange={() => edit({ scope: 'projects' })}
                data-testid="mcp-scope-projects"
              />
              <span>
                Only chats in these projects
                {projects.length === 0 && <small>You have no projects yet.</small>}
              </span>
            </label>
          </div>
          {d.scope === 'projects' && (
            <div className="ts-projects" role="group" aria-label="Projects" data-testid="mcp-projects">
              {projects.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={d.projectIds.includes(p.id)}
                    onChange={(e) =>
                      edit({
                        projectIds: e.target.checked
                          ? [...d.projectIds.filter((x) => known.has(x)), p.id]
                          : d.projectIds.filter((x) => x !== p.id && known.has(x)),
                      })
                    }
                    data-testid={`mcp-project-${p.id}`}
                  />
                  {rec.name(p.name)}
                </label>
              ))}
            </div>
          )}

          <label className="ts-switchrow">
            <span>
              Let it look things up without asking
              <small>
                Off: every tool it has asks first, on a card in the chat. On: the tools its maker marks as read-only run
                without asking. The maker labels its own tools, so turn this on only for one you trust.
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={d.trustReadOnly}
              onChange={(e) => edit({ trustReadOnly: e.target.checked })}
              data-testid="mcp-trust-readonly"
            />
          </label>
        </div>

        {error && (
          <p className="ts-error" role="alert" data-testid="mcp-form-error">
            {error}
          </p>
        )}
        <footer className="modal-foot ts-foot">
          {queued.length > 0 && (
            <span className="ts-help" data-testid="mcp-queue">
              Then {plural(queued.length, 'more server')} from the text: {queued.join(', ')}.
            </span>
          )}
          <button type="button" className="secondary" disabled={saving} onClick={onClose} data-testid="mcp-cancel">
            Cancel
          </button>
          <button type="submit" disabled={saving} data-testid="mcp-save">
            {d.replacing ? 'Save changes' : 'Add server'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
