import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModelProfile } from '../../electron/shared/profiles';
import { authLabel } from '../../electron/shared/mcp-catalog';
import type {
  AssistantDid,
  AssistantPluginProposal,
  AssistantProposal,
  AssistantState,
  ProviderId,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useChat } from '../chat/useChat';
import { Icon } from './Icon';
import { Markdown } from './Markdown';
import { offerToolServer } from '../toolServerHandoff';

// The assistant at the top of the window: a labeled box in the top bar that opens a wide panel
// under it. I ask for something to be set up (a folder, chats, a huddle, a reminder, a word to a
// chat) and it does it, on the model I pick. A setting or a setup command waits for my Accept on a
// card first. It is not a chat: it keeps a short conversation that "Start over" clears. What it can
// and can't do is always on screen.

const BUILT_IN: { provider: ProviderId; label: string }[] = [
  { provider: 'claude', label: 'Claude' },
  { provider: 'codex', label: 'Codex' },
  { provider: 'gemini', label: 'Gemini' },
  { provider: 'ollama', label: 'Ollama (local)' },
];

const EXAMPLES = [
  'Make a folder called Harbor with a Claude and a Codex chat in it',
  'Which chats are waiting for me?',
  'Set up Cloudflare or Tripo3D MCP for me and tell me what it can do',
];

/** One thing it did: said once, as a row with a button for what it made. */
function DidRow({
  d,
  onOpenChat,
  onToolServer,
  onUndo,
  onOpenPage,
}: {
  d: AssistantDid;
  onOpenPage(page: string): void;
  onOpenChat(projectId: number, chatId: number): void;
  onToolServer(setup: string, projectIds: number[]): void;
  onUndo(id: number): void;
}) {
  const [showing, setShowing] = useState(false);
  const open = d.open;
  return (
    <li className={`asst-row${d.tone ? ` ${d.tone}` : ''}`} data-testid="assistant-did-row">
      <span className="asst-row-tile" aria-hidden="true">
        <Icon name={d.tone === 'no' ? 'alert' : d.tone === 'key' ? 'shield' : 'check'} size={13} />
      </span>
      <span className="asst-row-text">
        <strong>{d.text}</strong>
        {d.detail && <span>{d.detail}</span>}
        {open?.kind === 'output' && showing && (
          <pre className="asst-output" data-testid="assistant-output">
            {open.output}
          </pre>
        )}
      </span>
      <span className="asst-row-ctl">
        {open?.kind === 'chat' && (
          <button type="button" className="secondary small" onClick={() => onOpenChat(open.projectId, open.chatId)}>
            Open chat
          </button>
        )}
        {open?.kind === 'tool-server' && (
          <button
            type="button"
            className="small"
            onClick={() => onToolServer(open.setup, open.projectIds)}
            data-testid="assistant-tool-server"
          >
            Check it and add your key
          </button>
        )}
        {open?.kind === 'page' && (
          <button type="button" className="secondary small" onClick={() => onOpenPage(open.page)}>
            {open.label}
          </button>
        )}
        {open?.kind === 'output' && (
          <button
            type="button"
            className="secondary small"
            aria-expanded={showing}
            onClick={() => setShowing((v) => !v)}
            data-testid="assistant-show-output"
          >
            {showing ? 'Hide output' : 'Show output'}
          </button>
        )}
        {d.undo && (
          <button type="button" className="secondary small" onClick={() => onUndo(d.id)} data-testid="assistant-undo">
            Put back
          </button>
        )}
      </span>
    </li>
  );
}

/** A card waiting for my Accept: settings to change, or one setup command. Nothing happens before it. */
function ProposalCard({
  p,
  onAnswer,
}: {
  p: AssistantProposal;
  onAnswer(id: number, accept: boolean, only?: string[]): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string[]>(p.kind === 'settings' ? p.changes.map((c) => c.setting) : []);
  const answer = (accept: boolean, only?: string[]) => {
    setBusy(true);
    void onAnswer(p.id, accept, only).finally(() => setBusy(false));
  };
  if (p.kind === 'command')
    return (
      <div className="asst-card" role="group" aria-label="Command to run" data-testid="assistant-proposal">
        <div className="asst-card-head">
          <Icon name="terminal" size={15} />
          <strong>Run this command?</strong>
        </div>
        <pre className="asst-cmd" data-testid="assistant-command">
          {p.command}
        </pre>
        <div className="asst-card-row">
          <span className="asst-card-text">
            <strong>Why</strong>
            <span>{p.why}</span>
          </span>
        </div>
        <div className="asst-card-row">
          <span className="asst-card-text">
            <strong>Where</strong>
            <span>
              On this PC, in an empty temporary folder, for 3 minutes at most. It can use the internet, so it may
              download what it names. Nothing runs until you press Run it.
            </span>
          </span>
        </div>
        <div className="asst-card-acts">
          <button
            type="button"
            className="small"
            disabled={busy}
            onClick={() => answer(true)}
            data-testid="assistant-accept"
          >
            {busy ? 'Running...' : 'Run it'}
          </button>
          <button
            type="button"
            className="secondary small"
            disabled={busy}
            onClick={() => answer(false)}
            data-testid="assistant-decline"
          >
            Not now
          </button>
        </div>
      </div>
    );
  const n = p.changes.length;
  return (
    <div className="asst-card" role="group" aria-label="Settings to change" data-testid="assistant-proposal">
      <div className="asst-card-head">
        <Icon name="settings" size={15} />
        <strong>{n === 1 ? 'Change this setting?' : `Change ${n} settings?`}</strong>
      </div>
      {p.changes.map((c) => (
        <label key={c.setting} className="asst-card-row" data-testid={`assistant-change-${c.setting}`}>
          {choosing && (
            <input
              type="checkbox"
              checked={picked.includes(c.setting)}
              onChange={(e) =>
                setPicked((cur) => (e.target.checked ? [...cur, c.setting] : cur.filter((x) => x !== c.setting)))
              }
            />
          )}
          <span className="asst-card-text">
            <strong>{c.label}</strong>
            <span>{c.where}</span>
          </span>
          <span className="asst-from">
            <span className="visually-hidden">from </span>
            {c.from}
          </span>
          <Icon name="chevronRight" size={13} />
          <span className="asst-to">
            <span className="visually-hidden">to </span>
            {c.to}
          </span>
        </label>
      ))}
      <div className="asst-card-acts">
        {choosing ? (
          <button
            type="button"
            className="small"
            disabled={busy || picked.length === 0}
            onClick={() => answer(true, picked)}
            data-testid="assistant-accept"
          >
            Accept the ticked {picked.length === 1 ? 'one' : `${picked.length}`}
          </button>
        ) : (
          <button
            type="button"
            className="small"
            disabled={busy}
            onClick={() => answer(true)}
            data-testid="assistant-accept"
          >
            {n === 1 ? 'Accept' : n === 2 ? 'Accept both' : `Accept all ${n}`}
          </button>
        )}
        {n > 1 && !choosing && (
          <button
            type="button"
            className="secondary small"
            disabled={busy}
            onClick={() => setChoosing(true)}
            data-testid="assistant-choose"
          >
            Choose one by one
          </button>
        )}
        <button
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() => answer(false)}
          data-testid="assistant-decline"
        >
          Not now
        </button>
      </div>
    </div>
  );
}

/** A plugin from the built-in directory, staged for me: what it is, what it can and can't do, its key box. Nothing is installed before Approve. */
function PluginCard({
  proposal,
  onApproved,
  onDismissed,
  onOpenSettings,
}: {
  proposal: AssistantPluginProposal;
  onApproved(next: AssistantState, summary: string): void;
  onDismissed(next: AssistantState): void;
  onOpenSettings(): void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(proposal.secretNames.map((n) => [n, ''])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const approve = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const secrets = proposal.secretNames.map((name) => ({ name, value: values[name] ?? '' }));
      const res = await unwrap(
        api.assistant.approveProposal({
          id: proposal.id,
          secrets,
          replaceExisting: proposal.alreadyInstalled || undefined,
        }),
      );
      const summary = res.probe.ok
        ? `${proposal.title} connected (${res.probe.tools.length} ${res.probe.tools.length === 1 ? 'tool' : 'tools'}).`
        : `${proposal.title} saved, but the connection check failed: ${res.probe.error ?? 'check Settings'}`;
      onApproved(res.state, summary);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const dismiss = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await unwrap(api.assistant.dismissProposal({ id: proposal.id }));
      onDismissed(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const target =
    proposal.transport === 'stdio'
      ? [proposal.command ?? '', ...proposal.args].filter(Boolean).join(' ')
      : (proposal.url ?? '');

  return (
    <div
      className="asst-card asst-proposal"
      role="group"
      aria-label={`Set up ${proposal.title}`}
      data-testid={`assistant-proposal-${proposal.name}`}
    >
      <div className="asst-proposal-head">
        <strong>{proposal.title}</strong>
        <span className="asst-pill">{proposal.maintainer === 'official' ? 'Official' : 'Community'}</span>
        <span className="asst-pill">{authLabel(proposal.auth)}</span>
        {proposal.alreadyInstalled && <span className="asst-pill">Installed</span>}
      </div>
      <p className="asst-proposal-blurb">{proposal.blurb}</p>
      {target && <code className="asst-proposal-target">{target}</code>}
      <details className="asst-proposal-details">
        <summary>What it can and cannot do</summary>
        <div className="asst-proposal-lists">
          <div>
            <span className="asst-proposal-label">Can do</span>
            <ul>
              {proposal.canDo.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div>
            <span className="asst-proposal-label">Limits and cannot do</span>
            <ul>
              {proposal.cannotDo.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
      </details>
      {proposal.secretNames.length > 0 && (
        <div className="asst-proposal-secrets">
          {proposal.secretNames.map((name) => (
            <label key={name} className="asst-proposal-secret">
              <span>{name}</span>
              <input
                type="password"
                className="text-input"
                autoComplete="off"
                spellCheck={false}
                placeholder={`Paste ${name}: kept encrypted, never given to a model`}
                value={values[name] ?? ''}
                onChange={(e) => {
                  setValues((cur) => ({ ...cur, [name]: e.target.value }));
                  if (error) setError(null);
                }}
                data-testid={`assistant-proposal-secret-${name}`}
              />
            </label>
          ))}
        </div>
      )}
      {proposal.alreadyInstalled && (
        <p className="asst-proposal-error" data-testid={`assistant-proposal-replace-note-${proposal.name}`}>
          A server named {proposal.name} is already installed. Approving replaces its setup and resets read-only trust.
        </p>
      )}
      {error && (
        <p className="asst-proposal-error" role="alert" data-testid={`assistant-proposal-error-${proposal.name}`}>
          {error}
        </p>
      )}
      <div className="asst-proposal-actions">
        <button
          type="button"
          className="small"
          disabled={busy}
          onClick={() => void approve()}
          data-testid={`assistant-proposal-approve-${proposal.name}`}
        >
          {busy
            ? proposal.auth === 'oauth'
              ? 'Waiting for browser...'
              : 'Installing...'
            : proposal.alreadyInstalled
              ? proposal.auth === 'oauth'
                ? 'Replace and sign in'
                : 'Replace and install'
              : proposal.auth === 'oauth'
                ? 'Approve and sign in'
                : 'Approve and install'}
        </button>
        {proposal.setupUrl && (
          <button
            type="button"
            className="secondary small"
            disabled={busy}
            onClick={() => window.open(proposal.setupUrl!, '_blank')}
          >
            Its maker's page
          </button>
        )}
        <button type="button" className="ghost small" disabled={busy} onClick={onOpenSettings}>
          Open Tools
        </button>
        <button
          type="button"
          className="ghost small"
          disabled={busy}
          onClick={() => void dismiss()}
          data-testid={`assistant-proposal-dismiss-${proposal.name}`}
        >
          Not now
        </button>
      </div>
    </div>
  );
}

/**
 * The conversation, read from its scratch chat. Under each of its answers: what it did for that
 * question, once, and any card waiting for me. Mounted only while there is a chat.
 */
function AssistantThread({
  chatId,
  state,
  onOpenChat,
  onToolServer,
  onAnswer,
  onUndo,
  onState,
  onOpenTools,
  onOpenPage,
  onError,
}: {
  onOpenPage(page: string): void;
  chatId: number;
  state: AssistantState;
  /** A plugin card was approved or put away: the assistant's state after it. */
  onState(next: AssistantState): void;
  onOpenTools(): void;
  onOpenChat(projectId: number, chatId: number): void;
  onToolServer(setup: string, projectIds: number[]): void;
  onAnswer(id: number, accept: boolean, only?: string[]): Promise<void>;
  onUndo(id: number): void;
  onError(message: string): void;
}) {
  const { snap } = useChat(chatId, onError);
  const end = useRef<HTMLDivElement>(null);
  const messages = snap?.items.flatMap((i) => (i.type === 'message' ? [i] : [])) ?? [];
  const shown = state.did.filter((d) => !d.quiet);
  const count =
    messages.length + (snap?.draft.length ?? 0) + shown.length + state.proposals.length + state.plugins.length;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [count]);
  if (!snap) return null;

  // My questions in order are turns 1, 2, 3: each one's rows and cards go after its answer.
  const parts: ReactNode[] = [];
  let turn = 0;
  const after = (t: number) => {
    const rows = shown.filter((d) => d.turn === t);
    const cards = state.proposals.filter((p) => p.turn === t);
    if (rows.length)
      parts.push(
        <ul key={`did-${t}`} className="asst-did" aria-label="What it did" data-testid="assistant-did">
          {rows.map((d) => (
            <DidRow
              key={d.id}
              d={d}
              onOpenChat={onOpenChat}
              onToolServer={onToolServer}
              onUndo={onUndo}
              onOpenPage={onOpenPage}
            />
          ))}
        </ul>,
      );
    for (const p of cards) parts.push(<ProposalCard key={`card-${p.id}`} p={p} onAnswer={onAnswer} />);
    for (const p of state.plugins.filter((x) => x.turn === t))
      parts.push(
        <PluginCard
          key={`plugin-${p.id}`}
          proposal={p}
          onApproved={(next) => onState(next)}
          onDismissed={onState}
          onOpenSettings={onOpenTools}
        />,
      );
  };
  for (const m of messages) {
    if (m.author === 'affluent') {
      if (turn > 0) after(turn);
      turn++;
    }
    parts.push(
      <div key={m.id} className={`asst-msg ${m.author === 'affluent' ? 'mine' : 'theirs'}`}>
        {m.author === 'affluent' ? <p>{m.text}</p> : <Markdown text={m.text} />}
      </div>,
    );
  }
  if (snap.draft)
    parts.push(
      <div key="draft" className="asst-msg theirs">
        <Markdown text={snap.draft} />
      </div>,
    );
  if (turn > 0) after(turn);
  return (
    <div className="asst-thread" data-testid="assistant-thread">
      {parts}
      <div ref={end} />
    </div>
  );
}

export function AssistantBar({
  edition,
  profiles,
  onOpenChat,
  onOpenPage,
  onChanged,
  onError,
}: {
  edition: 'public' | 'private' | null;
  profiles: readonly ModelProfile[];
  onOpenChat(projectId: number, chatId: number): void;
  onOpenPage(page: string): void;
  /** It made or moved something the sidebar shows. */
  onChanged(): void;
  onError(message: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<AssistantState | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  const load = useCallback(() => {
    unwrap(api.assistant.get()).then(setState).catch(report);
  }, [report]);
  useEffect(load, [load]);

  // Its scratch chat tells us when it did something, changed the sidebar, or wants a page shown.
  const chatId = state?.chatId ?? null;
  useEffect(() => {
    if (chatId === null) return;
    return api.chats.onEvent(({ chatId: id, event }) => {
      if (id !== chatId) return;
      if (event.kind === 'assistant-did' || event.kind === 'busy') load();
      if (event.kind === 'assistant-changed') onChanged();
      if (event.kind === 'assistant-open') {
        if (event.chatId !== null && event.projectId !== null) onOpenChat(event.projectId, event.chatId);
        else if (event.page) onOpenPage(event.page);
      }
    });
  }, [chatId, load, onChanged, onOpenChat, onOpenPage]);

  // The panel opens under the box, kept inside the window.
  const [panelLeft, setPanelLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = button.current?.getBoundingClientRect();
      if (!b) return;
      const width = Math.min(700, window.innerWidth - 32);
      const left = b.left + b.width / 2 - width / 2;
      setPanelLeft(Math.round(Math.max(16, Math.min(left, window.innerWidth - width - 16))));
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Ctrl+J opens it from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const ask = async (q: string) => {
    const t = q.trim();
    if (!t || sending) return;
    setSending(true);
    try {
      setState(await unwrap(api.assistant.ask({ text: t })));
      setText('');
    } catch (e) {
      report(e);
    } finally {
      setSending(false);
    }
  };

  const options = [
    ...(edition === 'private' ? BUILT_IN : BUILT_IN.filter((b) => b.provider === 'ollama')).map((b) => ({
      value: b.provider as string,
      label: b.label,
    })),
    ...profiles.map((p) => ({ value: `profile:${p.id}`, label: p.name })),
  ];
  const current = state
    ? state.model.provider === 'api'
      ? `profile:${state.model.profileId}`
      : state.model.provider
    : '';
  const pickModel = (value: string) => {
    const input = value.startsWith('profile:')
      ? { provider: 'api' as ProviderId, profileId: value.slice(8) }
      : { provider: value as ProviderId };
    unwrap(api.assistant.setModel(input)).then(setState).catch(report);
  };

  const answer = async (id: number, accept: boolean, only?: string[]) => {
    try {
      setState(await unwrap(api.assistant.answer({ id, accept, ...(only ? { only } : {}) })));
    } catch (e) {
      report(e);
      load();
    }
  };
  const undo = (id: number) => unwrap(api.assistant.undo({ id })).then(setState).catch(report);
  // The tool server it filled in: Settings opens with the Add dialog ready for me to check and finish.
  const toolServer = (setup: string, projectIds: number[]) => {
    offerToolServer({ setup, projectIds });
    setOpen(false);
    onOpenPage('tools');
  };
  const openChat = (projectId: number, id: number) => {
    setOpen(false);
    onOpenChat(projectId, id);
  };

  const busy = Boolean(state?.busy) || sending;
  const waiting = (state?.proposals.length ?? 0) + (state?.plugins.length ?? 0);
  return (
    <div className="asst">
      <button
        ref={button}
        type="button"
        className={`asst-field ${open ? 'active' : ''}`}
        aria-expanded={open}
        aria-controls="assistant-panel"
        onClick={() => setOpen((o) => !o)}
        title="Ask Nightport to set something up (Ctrl+J)"
        aria-label="Ask Nightport"
        data-testid="assistant-button"
      >
        <Icon name="sparkle" size={15} />
        <span className="asst-field-long">Ask Nightport to set something up</span>
        <span className="asst-field-short">Ask Nightport</span>
        {waiting > 0 ? (
          <span className="asst-field-wait" data-testid="assistant-waiting">
            {waiting} waiting for you
          </span>
        ) : busy ? (
          <span className="asst-dot" aria-label="working" />
        ) : (
          <span className="asst-field-key">Ctrl+J</span>
        )}
      </button>
      {open && <div className="asst-dim" onMouseDown={() => setOpen(false)} aria-hidden="true" />}
      {open && (
        <div
          ref={panel}
          id="assistant-panel"
          className="asst-panel"
          style={panelLeft === null ? undefined : { left: panelLeft, transform: 'none' }}
          role="dialog"
          aria-label="Ask Nightport"
          data-testid="assistant-panel"
        >
          <div className="asst-head">
            <strong>
              <Icon name="sparkle" size={15} />
              Ask Nightport
            </strong>
            <label className="asst-model">
              <span className="visually-hidden">Model it uses</span>
              <select
                className="text-input"
                value={current}
                onChange={(e) => pickModel(e.target.value)}
                disabled={busy}
                data-testid="assistant-model"
              >
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="ghost small"
              disabled={busy || chatId === null}
              onClick={() => {
                void unwrap(api.assistant.reset()).then(setState).catch(report);
              }}
              data-testid="assistant-reset"
            >
              Start over
            </button>
            <button type="button" className="ghost icon-only" aria-label="Close (Esc)" onClick={() => setOpen(false)}>
              <Icon name="x" size={15} />
            </button>
          </div>

          <div className="asst-limits" data-testid="assistant-limits">
            <div className="yes">
              <Icon name="check" size={14} />
              <span>
                <strong>It can</strong>
                make folders and chats, start a huddle, set a reminder, send a message to any chat and open a page. Once
                you accept, it can also change a setting, run a setup command, or add a tool server from the plugin
                list.
              </span>
            </div>
            <div className="no">
              <Icon name="shield" size={14} />
              <span>
                <strong>It can't</strong>
                delete or archive anything, see or type your keys, change your safety rules, or run anything you haven't
                accepted. Those stay yours.
              </span>
            </div>
          </div>

          {chatId === null || !state ? (
            <div className="asst-examples" data-testid="assistant-empty">
              {EXAMPLES.map((q) => (
                <button key={q} type="button" className="ghost small" onClick={() => setText(q)}>
                  {q}
                </button>
              ))}
            </div>
          ) : (
            <AssistantThread
              chatId={chatId}
              state={state}
              onOpenChat={openChat}
              onToolServer={toolServer}
              onOpenPage={(page) => {
                setOpen(false);
                onOpenPage(page);
              }}
              onAnswer={answer}
              onUndo={(id) => void undo(id)}
              onState={(next) => {
                setState(next);
                onChanged();
              }}
              onOpenTools={() => {
                setOpen(false);
                onOpenPage('tools');
              }}
              onError={onError}
            />
          )}

          <div className="asst-ask">
            <label className="visually-hidden" htmlFor="assistant-input">
              What should it set up?
            </label>
            <textarea
              id="assistant-input"
              ref={box}
              className="text-input"
              rows={2}
              value={text}
              placeholder="What should it set up?"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void ask(text);
                }
              }}
              data-testid="assistant-input"
            />
            {state?.busy ? (
              <button
                type="button"
                className="secondary"
                onClick={() => unwrap(api.assistant.stop()).then(setState).catch(report)}
                data-testid="assistant-stop"
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={!text.trim() || sending}
                onClick={() => void ask(text)}
                data-testid="assistant-send"
              >
                Ask
              </button>
            )}
          </div>
          <p className="asst-foot muted">
            Answers on {state?.modelName ?? 'your model'} and uses that plan. Keeps only this short conversation; Start
            over clears it.
          </p>
        </div>
      )}
    </div>
  );
}
