import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModelProfile } from '../../electron/shared/profiles';
import { authLabel } from '../../electron/shared/mcp-catalog';
import type {
  AssistantDid,
  AssistantOutcome,
  AssistantPluginProposal,
  AssistantProposal,
  AssistantState,
  ProviderId,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { isReady, useReadiness, withReadiness } from '../aiReady';
import { useChat } from '../chat/useChat';
import { ariaKeys, useKeybindings } from '../keybindings';
import { Icon, type IconName } from './Icon';
import { helpFor } from './find/help-topic';
import { GrowingMarkdown, Markdown } from './Markdown';
import { LinkChatContext } from './snippetContext';
import { offerToolServer } from '../toolServerHandoff';
import {
  canRetryOutcome,
  collectUnmatchedOutcomes,
  detectGuardrailNotice,
  formatOutcomeErrorCopy,
  outcomeHeading,
  outcomeTone,
  shouldShowOutcomeCard,
  unresolvedOutcomeAttention,
} from './assistantOutcomeView';
import './assistant-bar.css';
import { Select } from './Select';
import { Button } from '../ui';

// The assistant at the top of the window: a labeled box in the top bar that opens a wide panel
// under it. You ask for something to be set up (a folder, chats, a huddle, a reminder, a word to a
// chat) and it does it, on the model you pick. A setting or a setup command waits for your Accept
// on a card first. Every turn ends in a visible outcome bubble; guardrails appear inline only when
// triggered.

const BUILT_IN: { provider: ProviderId; label: string }[] = [
  { provider: 'claude', label: 'Claude' },
  { provider: 'codex', label: 'ChatGPT' },
  { provider: 'gemini', label: 'Gemini' },
  { provider: 'ollama', label: 'Private AI' },
];

/** The panel's width for a window this wide: the same steps as assistant-bar.css. */
// 620 at a normal size, so the panel sits over the chat under its box instead of spreading over the sidebar.
const panelWidth = (w: number): number => Math.min(w >= 2200 ? 1000 : w >= 1600 ? 860 : 620, w - 32);

/** Sent on window to open the panel from elsewhere. */
export const ASK_EVENT = 'nightport:ask';

const EXAMPLES = [
  'How do I undo a change?',
  'Get the shop tested and its menu designed, by whoever fits',
  'Make a folder called Harbor with a Claude and a ChatGPT chat in it',
  'Which chats are waiting for me?',
  'How do I use my chats from my phone?',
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
  const rec = useRedactor();
  const open = d.open;
  return (
    <li className={`asst-row${d.tone ? ` ${d.tone}` : ''}`} data-testid="assistant-did-row">
      <span className="asst-row-tile" aria-hidden="true">
        <Icon name={d.tone === 'no' ? 'alert' : d.tone === 'key' ? 'shield' : 'check'} size={13} />
      </span>
      <span className="asst-row-text">
        <strong>{rec.text(d.text)}</strong>
        {d.detail && <span>{rec.text(d.detail)}</span>}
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
  const rec = useRedactor();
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
              On this computer, in an empty temporary folder, for 3 minutes at most. It can use the internet, so it may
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
            <span>{rec.text(c.where)}</span>
          </span>
          <span className="asst-from">
            <span className="visually-hidden">from </span>
            {rec.text(c.from)}
          </span>
          <Icon name="chevronRight" size={13} />
          <span className="asst-to">
            <span className="visually-hidden">to </span>
            {rec.text(c.to)}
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

/** Keys pasted into a plugin's card and not sent yet, by card: closing the panel doesn't lose them. In memory only. */
const pastedKeys = new Map<string, Record<string, string>>();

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
  const [values, setValues] = useState<Record<string, string>>(
    () => pastedKeys.get(proposal.id) ?? Object.fromEntries(proposal.secretNames.map((n) => [n, ''])),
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
      pastedKeys.delete(proposal.id);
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
      pastedKeys.delete(proposal.id);
      onDismissed(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const rec = useRedactor();
  const target =
    proposal.transport === 'stdio'
      ? [proposal.command ?? '', ...proposal.args].filter(Boolean).join(' ')
      : (proposal.url ?? '');
  const shownTitle = proposal.maintainer === 'custom' ? rec.text(proposal.title) : proposal.title;
  const shownBlurb = proposal.maintainer === 'custom' ? rec.text(proposal.blurb) : proposal.blurb;
  const shownTarget = target && proposal.maintainer === 'custom' ? rec.text(target) : target;

  return (
    <div
      className="asst-card asst-proposal"
      role="group"
      aria-label={`Set up ${shownTitle}`}
      data-testid={`assistant-proposal-${proposal.name}`}
    >
      <div className="asst-proposal-head">
        <strong>{shownTitle}</strong>
        <span className="asst-pill">
          {proposal.maintainer === 'official'
            ? 'Official'
            : proposal.maintainer === 'custom'
              ? 'Custom server'
              : 'Community'}
        </span>
        <span className="asst-pill">{authLabel(proposal.auth)}</span>
        {proposal.alreadyInstalled && <span className="asst-pill">Installed</span>}
      </div>
      {proposal.reason && (
        <p className="asst-outcome-question" data-testid={`assistant-proposal-reason-${proposal.name}`}>
          {rec.text(proposal.reason)}
        </p>
      )}
      <p className="asst-proposal-blurb">{shownBlurb}</p>
      {shownTarget && <code className="asst-proposal-target">{shownTarget}</code>}
      <details className="asst-proposal-details">
        <summary>What it can and cannot do</summary>
        <div className="asst-proposal-lists">
          <div>
            <span className="asst-proposal-label">Can do</span>
            <ul>
              {proposal.canDo.map((line) => (
                <li key={line}>{proposal.maintainer === 'custom' ? rec.text(line) : line}</li>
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
                  const next = { ...values, [name]: e.target.value };
                  pastedKeys.set(proposal.id, next);
                  setValues(next);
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

/** Under an answer about how something works: what Help says of it in a line, and the way there. */
function TakeMeThere({ question, onOpenPage }: { question: string; onOpenPage(page: string): void }) {
  const topic = helpFor(question);
  if (!topic) return null;
  // One without a page of its own has its steps in Help.
  const go = topic.go && !('do' in topic.go && topic.go.do === 'assistant');
  return (
    <div className="asst-there" data-testid="assistant-there" data-topic={topic.id}>
      <p>
        <strong>{topic.title}.</strong> {topic.what}
      </p>
      <div className="asst-there-acts">
        {go && (
          <Button
            kind="main"
            size="sm"
            onClick={() => onOpenPage(`guide:${topic.id}`)}
            testId="assistant-take-me"
            aria-label={`Take me there: ${topic.title}`}
          >
            {topic.goLabel ?? 'Take me there'}
          </Button>
        )}
        <Button size="sm" onClick={() => onOpenPage(`help:${topic.id}`)} testId="assistant-show-steps">
          Show the steps
        </Button>
      </div>
    </div>
  );
}

/** One visible ending for a turn: confirmation + next action, or plain-English failure + Retry / Copy error. */
function OutcomeCard({
  outcome,
  busy,
  showQuestion,
  onRetry,
  onOpenChat,
  onToolServer,
  onOpenPage,
  onError,
}: {
  outcome: AssistantOutcome;
  busy: boolean;
  showQuestion?: boolean;
  onRetry(turn: number): void;
  onOpenChat(projectId: number, chatId: number): void;
  onToolServer(setup: string, projectIds: number[]): void;
  onOpenPage(page: string): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const tone = outcomeTone(outcome.status);
  const iconName: IconName =
    outcome.status === 'succeeded'
      ? 'check'
      : outcome.status === 'denied'
        ? 'shield'
        : outcome.status === 'cancelled'
          ? 'stop'
          : 'alert';

  const copyError = async () => {
    const payload = formatOutcomeErrorCopy(outcome);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is unavailable.');
      await navigator.clipboard.writeText(payload);
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 1800);
    } catch (e) {
      setCopyState('failed');
      onError(e instanceof Error ? e.message : 'Could not copy error details.');
      window.setTimeout(() => setCopyState('idle'), 2400);
    }
  };

  const showRetry = canRetryOutcome(outcome);
  const canCopyError = Boolean(outcome.detail) || outcome.status === 'failed' || outcome.status === 'interrupted';
  const next = outcome.next;
  const hasActions = showRetry || Boolean(next && next.kind !== 'retry') || canCopyError;

  return (
    <div
      className={`asst-outcome ${tone}`}
      role={outcome.status === 'failed' || outcome.status === 'interrupted' ? 'status' : undefined}
      data-testid="assistant-outcome"
      data-status={outcome.status}
      data-turn={outcome.turn}
    >
      <div className="asst-outcome-head">
        <span className="asst-outcome-tile" aria-hidden="true">
          <Icon name={iconName} size={13} />
        </span>
        <span className="asst-outcome-title">{outcomeHeading(outcome)}</span>
        {outcome.attempt > 1 && (
          <span className="asst-outcome-meta">
            <span className="asst-outcome-pill">Try {outcome.attempt}</span>
          </span>
        )}
      </div>
      {showQuestion && outcome.question && (
        <p className="asst-outcome-question" data-testid="assistant-outcome-question">
          Asked: {outcome.question}
        </p>
      )}
      <p className="asst-outcome-summary" data-testid="assistant-outcome-summary">
        {rec.text(outcome.summary)}
      </p>
      {(outcome.detail || outcome.code) && (
        <details className="asst-outcome-details" data-testid="assistant-outcome-detail">
          <summary>Show details</summary>
          {outcome.code && <div className="asst-outcome-code mono">Code: {outcome.code}</div>}
          {outcome.detail && <pre className="asst-output">{outcome.detail}</pre>}
        </details>
      )}
      {hasActions && (
        <div className="asst-outcome-acts">
          {showRetry && (
            <button
              type="button"
              className="small"
              disabled={busy}
              onClick={() => onRetry(outcome.turn)}
              data-testid="assistant-retry"
            >
              <Icon name="refresh" size={13} />
              Retry
            </button>
          )}
          {next?.kind === 'chat' && (
            <button
              type="button"
              className="secondary small"
              onClick={() => onOpenChat(next.projectId, next.chatId)}
              data-testid="assistant-next-action"
            >
              Open chat
            </button>
          )}
          {next?.kind === 'page' && (
            <button
              type="button"
              className="secondary small"
              onClick={() => onOpenPage(next.page)}
              data-testid="assistant-next-action"
            >
              {next.label}
            </button>
          )}
          {next?.kind === 'tool-server' && (
            <button
              type="button"
              className="small"
              onClick={() => onToolServer(next.setup, next.projectIds)}
              data-testid="assistant-next-action"
            >
              Check it and add your key
            </button>
          )}
          {canCopyError && (
            <button
              type="button"
              className="secondary small"
              onClick={() => void copyError()}
              data-testid="assistant-copy-error"
            >
              <Icon name={copyState === 'copied' ? 'check' : copyState === 'failed' ? 'alert' : 'copy'} size={13} />
              {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy error'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The conversation, read from its scratch chat. Under each of its answers: what it did for that
 * question, any card waiting for you, its terminal outcome bubble, and a contextual 1-line
 * guardrail if triggered. Mounted only while there is a chat.
 */
function AssistantThread({
  chatId,
  state,
  busy,
  onOpenChat,
  onToolServer,
  onAnswer,
  onUndo,
  onRetry,
  onState,
  onOpenTools,
  onOpenPage,
  onError,
}: {
  onOpenPage(page: string): void;
  chatId: number;
  state: AssistantState;
  busy: boolean;
  /** A plugin card was approved or put away: the assistant's state after it. */
  onState(next: AssistantState): void;
  onOpenTools(): void;
  onOpenChat(projectId: number, chatId: number): void;
  onToolServer(setup: string, projectIds: number[]): void;
  onAnswer(id: number, accept: boolean, only?: string[]): Promise<void>;
  onUndo(id: number): void;
  onRetry(turn: number): void;
  onError(message: string): void;
}) {
  const { snap } = useChat(chatId, onError);
  const box = useRef<HTMLDivElement>(null);
  /** At the bottom, so new lines are followed. Scrolled up to read, it stays where I am. */
  const following = useRef(true);
  const wasBusy = useRef(busy);
  const messages = snap?.items.flatMap((i) => (i.type === 'message' ? [i] : [])) ?? [];
  const shown = state.did.filter((d) => !d.quiet);
  const outcomes = state.outcomes ?? [];
  const count =
    messages.length +
    (snap?.draft.length ?? 0) +
    shown.length +
    state.proposals.length +
    state.plugins.length +
    outcomes.length;
  useEffect(() => {
    // Something I just asked for is always shown.
    if (busy && !wasBusy.current) following.current = true;
    wasBusy.current = busy;
    const el = box.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [count, busy]);
  if (!snap && outcomes.length === 0) return null;

  // Track rendered outcome IDs so unmatched outcomes (e.g. failed send before a user message was
  // stored) still render visibly instead of leaving the thread blank.
  const parts: ReactNode[] = [];
  const renderedOutcomeIds = new Set<string>();
  for (const o of outcomes.filter((x) => x.turn === 0)) {
    renderedOutcomeIds.add(o.id);
    parts.push(
      <OutcomeCard
        key={`outcome-${o.id}`}
        outcome={o}
        busy={busy}
        showQuestion
        onRetry={onRetry}
        onOpenChat={onOpenChat}
        onToolServer={onToolServer}
        onOpenPage={onOpenPage}
        onError={onError}
      />,
    );
  }

  // Your questions in order are turns 1, 2, 3: each one's rows, cards, outcome and guardrail go after its answer.
  let turn = 0;
  let turnReply = '';
  let question = '';
  const after = (t: number, replyText: string) => {
    const rows = shown.filter((d) => d.turn === t);
    const cards = state.proposals.filter((p) => p.turn === t);
    const outcome = outcomes.find((o) => o.turn === t);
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
    if (outcome) {
      renderedOutcomeIds.add(outcome.id);
      if (shouldShowOutcomeCard(outcome, rows)) {
        parts.push(
          <OutcomeCard
            key={`outcome-${outcome.id}`}
            outcome={outcome}
            busy={busy}
            onRetry={onRetry}
            onOpenChat={onOpenChat}
            onToolServer={onToolServer}
            onOpenPage={onOpenPage}
            onError={onError}
          />,
        );
      }
    }
    parts.push(<TakeMeThere key={`there-${t}`} question={question} onOpenPage={onOpenPage} />);
    const guardrail = detectGuardrailNotice(outcome, rows, replyText);
    if (guardrail) {
      parts.push(
        <div key={`guard-${t}`} className="asst-guardrail" data-testid="assistant-guardrail">
          <Icon name="shield" size={13} />
          <span>{guardrail}</span>
        </div>,
      );
    }
  };
  for (const m of messages) {
    if (m.author === 'affluent') {
      if (turn > 0) after(turn, turnReply);
      turn++;
      turnReply = '';
      question = m.text;
    } else {
      turnReply = turnReply ? `${turnReply}\n${m.text}` : m.text;
      if (m.kind === 'error' && outcomes.some((o) => o.turn === turn)) continue;
    }
    parts.push(
      <div key={m.id} className={`asst-msg ${m.author === 'affluent' ? 'mine' : 'theirs'}`}>
        {m.author === 'affluent' ? <p>{m.text}</p> : <Markdown text={m.text} />}
      </div>,
    );
  }
  if (snap?.draft)
    parts.push(
      <div key="draft" className="asst-msg theirs">
        <GrowingMarkdown text={snap.draft} />
      </div>,
    );
  if (turn > 0) after(turn, turnReply);
  // Handoff setup cards staged by project chats (turn === 0) stay visible at the bottom of the thread.
  for (const p of state.plugins.filter((x) => x.turn === 0)) {
    parts.push(
      <PluginCard
        key={`plugin-${p.id}`}
        proposal={p}
        onApproved={(next) => onState(next)}
        onDismissed={onState}
        onOpenSettings={onOpenTools}
      />,
    );
  }
  for (const o of collectUnmatchedOutcomes(outcomes, renderedOutcomeIds)) {
    parts.push(
      <OutcomeCard
        key={`outcome-${o.id}`}
        outcome={o}
        busy={busy}
        showQuestion
        onRetry={onRetry}
        onOpenChat={onOpenChat}
        onToolServer={onToolServer}
        onOpenPage={onOpenPage}
        onError={onError}
      />,
    );
  }
  if (busy && !snap?.draft) {
    parts.push(
      <div key="working" className="asst-working" data-testid="assistant-working">
        <span className="asst-working-dot" aria-hidden="true" />
        <span>Working...</span>
      </div>,
    );
  }
  return (
    <div
      ref={box}
      className="asst-thread"
      data-testid="assistant-thread"
      onScroll={(e) => {
        const el = e.currentTarget;
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      <LinkChatContext.Provider value={chatId}>{parts}</LinkChatContext.Provider>
    </div>
  );
}

/** Whether I'm typing somewhere: a text box or an editable text has the caret. */
const isWriting = (el: Element | null) =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLElement && el.isContentEditable) ||
  (el instanceof HTMLInputElement && /^(text|search|url|email|password|number|tel)$/.test(el.type));

export function AssistantBar({
  profiles,
  onOpenChat,
  onOpenPage,
  onChanged,
  onError,
  onSearch,
}: {
  edition: 'public' | 'private' | null;
  profiles: readonly ModelProfile[];
  onOpenChat(projectId: number, chatId: number): void;
  onOpenPage(page: string): void;
  /** It made or moved something the sidebar shows. */
  onChanged(): void;
  onError(message: string): void;
  /** Opens search (Ctrl+K), the bar's larger part. */
  onSearch(): void;
}) {
  const keys = useKeybindings();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<AssistantState | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const quiet = useRef(false);

  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  const load = useCallback(() => {
    unwrap(api.assistant.get()).then(setState).catch(report);
  }, [report]);
  useEffect(load, [load]);

  // Its scratch chat tells us when it did something, finished, failed, changed the sidebar, or wants a page shown.
  // Also listen globally for chat-to-assistant handoffs (page === 'assistant') even before the assistant has a chatId.
  const chatId = state?.chatId ?? null;
  useEffect(() => {
    return api.chats.onEvent(({ chatId: id, event }) => {
      if (event.kind === 'assistant-open' && event.page === 'assistant') {
        load();
        // A chat asked it something: it shows, but never takes the caret out of what I'm writing.
        quiet.current = isWriting(document.activeElement);
        setOpen(true);
        return;
      }
      if (chatId === null || id !== chatId) return;
      if (event.kind === 'assistant-did' || event.kind === 'busy' || event.kind === 'item') {
        load();
      }
      if (event.kind === 'assistant-changed') onChanged();
      if (event.kind === 'assistant-open') {
        if (event.chatId !== null && event.projectId !== null) onOpenChat(event.projectId, event.chatId);
        else if (event.page) {
          // Settings is a dialog, and a guide topic brings its steps along: the panel would lie over both.
          if (event.page === 'settings' || event.page.startsWith('guide:')) setOpen(false);
          onOpenPage(event.page);
        }
      }
    });
  }, [chatId, load, onChanged, onOpenChat, onOpenPage]);
  // A first question makes a new scratch chat, and its turn can be over before the lines above listen
  // to it (a program that isn't installed fails at once). So it is asked once more from here on, or
  // "Working..." would stay until I pressed Stop.
  useEffect(() => {
    if (chatId !== null) load();
  }, [chatId, load]);

  // The panel opens under the box, kept inside the window.
  const [panelLeft, setPanelLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = button.current?.getBoundingClientRect();
      if (!b) return;
      const width = panelWidth(window.innerWidth);
      const left = b.left + b.width / 2 - width / 2;
      setPanelLeft(Math.round(Math.max(16, Math.min(left, window.innerWidth - width - 16))));
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!quiet.current) box.current?.focus();
    quiet.current = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Help and the guide open it too.
  useEffect(() => {
    // From search it brings what I typed: in the box, for me to send, as a slip of Enter shouldn't act.
    const show = (e: Event) => {
      const said = e instanceof CustomEvent && typeof e.detail === 'string' ? e.detail.trim() : '';
      if (said) setText(said);
      setOpen(true);
    };
    window.addEventListener(ASK_EVENT, show);
    return () => window.removeEventListener(ASK_EVENT, show);
  }, []);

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
      // What I typed while it was sending stays.
      setText((cur) => (cur.trim() === t ? '' : cur));
    } catch (e) {
      report(e);
    } finally {
      setSending(false);
    }
  };

  const readiness = useReadiness();
  const options = [
    ...BUILT_IN.map((b) => ({
      value: b.provider as string,
      label: withReadiness(b.label, isReady(readiness, b)),
    })),
    ...profiles.map((p) => ({ value: `profile:${p.id}`, label: p.name })),
  ];
  const current = state
    ? state.model.provider === 'api'
      ? `profile:${state.model.profileId}`
      : state.model.provider
    : '';
  // On Ollama, which of the models installed on this PC it answers with.
  const onOllama = state?.model.provider === 'ollama';
  const [ollamaModels, setOllamaModels] = useState<{ value: string; label: string }[] | null>(null);
  useEffect(() => {
    if (!onOllama) return;
    let live = true;
    void unwrap(api.providers.models({ provider: 'ollama' }))
      .then((list) => live && setOllamaModels(list.map((m) => ({ value: m.value, label: m.displayName || m.value }))))
      .catch(() => live && setOllamaModels([]));
    return () => {
      live = false;
    };
  }, [onOllama]);
  const pickOllamaModel = (model: string) =>
    unwrap(api.assistant.setModel({ provider: 'ollama', model: model || null }))
      .then(setState)
      .catch(report);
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
  const retry = (turn: number) => {
    if (sending) return;
    setSending(true);
    void unwrap(api.assistant.retry({ turn }))
      .then(setState)
      .catch(report)
      .finally(() => setSending(false));
  };
  // The tool server it filled in: Settings opens with the Add dialog ready for you to check and finish.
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
  const outcomes = state?.outcomes ?? [];
  const attention = unresolvedOutcomeAttention(outcomes);
  const carryoverOutcomes = chatId === null ? outcomes : [];
  const hasResettable = chatId !== null || outcomes.length > 0;
  return (
    <div className="asst asst-bar">
      <button
        type="button"
        className="asst-search"
        onClick={onSearch}
        aria-label="Search, or ask how to do something"
        aria-keyshortcuts={ariaKeys(keys.palette)}
        title={`Search, or ask how to do something (${keys.palette})`}
        data-testid="open-palette"
      >
        <Icon name="search" size={15} />
        <span className="asst-search-long">Search, or ask how to do something</span>
        <span className="asst-search-short">Search or ask</span>
        <span className="asst-field-key">{keys.palette}</span>
      </button>
      <button
        ref={button}
        type="button"
        className={`asst-field ${open ? 'active' : ''}`}
        aria-expanded={open}
        aria-controls="assistant-panel"
        onClick={() => setOpen((o) => !o)}
        title="Ask Nightport to get something done, or how something works (Ctrl+J)"
        aria-label="Ask Nightport"
        data-testid="assistant-button"
      >
        <Icon name="sparkle" size={15} />
        <span>Ask</span>
        {waiting > 0 ? (
          <span className="asst-field-wait" data-testid="assistant-waiting">
            {waiting} waiting for you
          </span>
        ) : busy ? (
          <span className="asst-dot" aria-label="working" />
        ) : attention ? (
          <span
            className={`asst-field-alert${attention === 'interrupted' ? ' warn' : ''}`}
            data-testid="assistant-attention"
          >
            {attention === 'interrupted' ? 'Interrupted' : 'Needs retry'}
          </span>
        ) : null}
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
            <strong className="asst-head-title">
              <Icon name="sparkle" size={15} />
              Ask Nightport
            </strong>
            <button
              type="button"
              className="ghost small"
              disabled={busy || !hasResettable}
              onClick={() => {
                void unwrap(api.assistant.reset())
                  .then((next) => {
                    pastedKeys.clear();
                    setState(next);
                  })
                  .catch(report);
              }}
              data-testid="assistant-reset"
            >
              Start over
            </button>
            <button type="button" className="ghost icon-only" aria-label="Close (Esc)" onClick={() => setOpen(false)}>
              <Icon name="x" size={15} />
            </button>
          </div>

          {chatId === null || !state ? (
            <>
              {(state?.plugins.length ?? 0) > 0 && (
                <div className="asst-carryover" data-testid="assistant-handoff-plugins">
                  {state!.plugins.map((p) => (
                    <PluginCard
                      key={`plugin-${p.id}`}
                      proposal={p}
                      onApproved={(next) => setState(next)}
                      onDismissed={setState}
                      onOpenSettings={() => {
                        setOpen(false);
                        onOpenPage('tools');
                      }}
                    />
                  ))}
                </div>
              )}
              {carryoverOutcomes.length > 0 && (
                <div className="asst-carryover" data-testid="assistant-carryover">
                  {carryoverOutcomes.map((o) => (
                    <OutcomeCard
                      key={`outcome-${o.id}`}
                      outcome={o}
                      busy={busy}
                      showQuestion
                      onRetry={retry}
                      onOpenChat={openChat}
                      onToolServer={toolServer}
                      onOpenPage={(page) => {
                        setOpen(false);
                        onOpenPage(page);
                      }}
                      onError={onError}
                    />
                  ))}
                </div>
              )}
              <div className="asst-empty-wrap" data-testid="assistant-empty">
                <p className="asst-empty-lead">
                  Tell it what you want done. It hands each part to the agent whose role fits (or starts one), sets up
                  folders, chats and tool servers, and checks back on them.
                </p>
                <div className="asst-examples">
                  {EXAMPLES.map((q) => (
                    <button key={q} type="button" className="asst-example-chip" onClick={() => setText(q)}>
                      <Icon name="chevronRight" size={13} />
                      <span>{q}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <AssistantThread
              chatId={chatId}
              state={state}
              busy={busy}
              onOpenChat={openChat}
              onToolServer={toolServer}
              onOpenPage={(page) => {
                setOpen(false);
                onOpenPage(page);
              }}
              onAnswer={answer}
              onUndo={(id) => void undo(id)}
              onRetry={retry}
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
              Ask Nightport
            </label>
            <textarea
              id="assistant-input"
              ref={box}
              className="text-input"
              rows={2}
              value={text}
              placeholder={
                chatId === null ? 'Ask how something works, or say what you want done' : 'Ask something else'
              }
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
                aria-label="Ask"
                title="Ask (Enter)"
                data-testid="assistant-send"
              >
                <Icon name="send" size={16} />
              </button>
            )}
          </div>
          <div className="asst-foot">
            <span>Answered by</span>
            <label className="asst-model">
              <span className="visually-hidden">Which AI answers here</span>
              <Select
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
              </Select>
            </label>
            {onOllama && (
              <label className="asst-model">
                <span className="visually-hidden">Which model on this computer</span>
                <Select
                  className="text-input"
                  value={state?.model.model ?? ''}
                  onChange={(e) => pickOllamaModel(e.target.value)}
                  disabled={busy || ollamaModels === null}
                  data-testid="assistant-ollama-model"
                >
                  <option value="">
                    {ollamaModels === null
                      ? 'Reading models...'
                      : ollamaModels.length === 0
                        ? 'No models found'
                        : 'The usual model'}
                  </option>
                  {(ollamaModels ?? []).map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <span>It uses that plan. Only this short conversation is kept, until you start over.</span>
          </div>
        </div>
      )}
    </div>
  );
}
