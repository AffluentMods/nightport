import { useMemo, useState } from 'react';
import { redactToolInput } from '../../electron/shared/find-text';
import type { PermissionRequest } from '../../electron/shared/types';
import { ToolDetails, toolSummary } from './ToolCard';
import { Icon } from './Icon';
import { useRecording } from '../recording';

interface Props {
  request: PermissionRequest;
  providerName: string;
  /** Its working folder; left out where the chat's own page isn't open (a huddle). */
  cwd?: string;
  onAnswer(answer: {
    allow: boolean;
    message?: string;
    remember?: boolean;
    always?: boolean;
    server?: 'once' | 'always';
    browserSite?: boolean;
  }): void;
}

/** The crew tools say what they'd do in words: whom a message goes to, or that a helper starts. */
function crewTitle(tool: string, input: unknown): string | null {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const to = typeof i.to === 'string' ? i.to : '';
  if (tool === 'mcp__switchboard__message_chat')
    return `send this to ${/^\d+$/.test(to) ? `chat ${to}${typeof i.title === 'string' && i.title ? ` ("${i.title}")` : ''}` : to === 'codex' ? 'Codex (ChatGPT)' : to || 'another chat'}${i.wait === false ? '' : ' and wait for its answer'}`;
  if (tool === 'mcp__switchboard__start_helper')
    return 'start a helper on your helper account, in its own worktree, with this task';
  if (tool === 'mcp__switchboard__start_huddle') {
    const who = Array.isArray(i.with) && i.with.length ? i.with.join(' and ') : 'the other models';
    return i.mode === 'plan'
      ? `ask the others to plan: a huddle it leads, with fresh ${who}, once this turn ends, on this brief; no changes until they agree and you end the huddle, then it does the work`
      : `ask the others: a huddle it leads, with fresh ${who}, once this turn ends, on this brief`;
  }
  if (tool === 'mcp__switchboard__ask_assistant') {
    const target =
      typeof i.plugin === 'string' && i.plugin.trim()
        ? i.plugin.trim()
        : typeof i.name === 'string' && i.name.trim()
          ? i.name.trim()
          : typeof i.url === 'string' && i.url.trim()
            ? i.url.trim()
            : 'a tool server';
    const req = typeof i.request === 'string' && i.request.trim() ? `: "${i.request.trim().slice(0, 140)}"` : '';
    return `ask Ask Nightport (your manager) to set up ${target}${req}`;
  }
  return null;
}

export function PermissionCard({ request, providerName, cwd, onAnswer }: Props) {
  const [message, setMessage] = useState('');
  const { redactor: r, version } = useRecording();
  const leaf =
    cwd
      ?.replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || cwd;
  // What the card shows. The answer names the request by its id, so it is always for the real one.
  const input = useMemo(
    () => redactToolInput(r, request.input),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the version says when the masker changed
    [r, version, request.input],
  );
  const server = r.text(request.mcpServer);
  const site = r.on ? 'this site' : request.browserSite;
  const summary = toolSummary(request.tool, input);
  const crew = crewTitle(request.tool, request.input);
  const mcp = /^mcp__(.+?)__(.+)$/.exec(request.tool);
  // The command itself is in full under the title: the title doesn't repeat it.
  const command = request.tool === 'Bash' || request.tool === 'PowerShell';
  return (
    <div
      className="permission-card"
      role="group"
      aria-label={`Permission request for ${request.tool}`}
      data-testid="permission-card"
    >
      <div className="permission-title">
        <Icon name="alert" />
        {crew ? (
          <span data-testid="permission-crew">
            {providerName} wants to {r.text(crew)}
          </span>
        ) : command ? (
          <span>{providerName} wants to run this command</span>
        ) : (
          <span>
            {providerName} wants to use <strong>{mcp ? mcp[2]!.replace(/_/g, ' ') : request.tool}</strong>
            {mcp && ` from ${r.text(mcp[1]!.replace(/_/g, ' '))}`}
            {summary && (
              <span className="muted"> on {summary.length > 80 ? `${summary.slice(0, 80)}...` : summary}</span>
            )}
          </span>
        )}
      </div>
      {request.risk && (
        <div className="permission-risk" data-testid="permission-risk">
          <span className={`badge ${request.risk.once ? 'error' : 'warn'}`}>{request.risk.label}</span>
          <span className="small-label">
            {request.risk.once
              ? 'Even on Auto and Full auto this asks each time: it may be impossible to undo. Your yes covers this one step.'
              : "Nightport's own rules read this from the command."}
          </span>
        </div>
      )}
      {request.description && <div className="muted">{r.text(request.description)}</div>}
      <ToolDetails tool={request.tool} input={input} />
      {r.on && (
        <div className="small-label" data-testid="permission-recording">
          Recording mode is on, so names and paths here can be stand-ins. Your answer is for the real ones.
        </div>
      )}
      {cwd && leaf && (
        <div className="small-label">
          {/* The folder's own name; its whole path is a hover away, not a line of the card. */}
          Working folder:{' '}
          <span className="mono" title={r.path(cwd)}>
            {r.name(leaf)}
          </span>
        </div>
      )}
      <input
        className="text-input"
        placeholder={`Tell ${providerName} why, if you deny (optional)`}
        aria-label={`Tell ${providerName} why, if you deny`}
        value={message}
        maxLength={2000}
        onChange={(e) => setMessage(e.target.value)}
        data-testid="permission-message"
      />
      <div className="permission-actions">
        {request.mcpServer ? (
          // A tool server on Auto asks once per chat: until this job is done, or for good.
          <>
            <button
              type="button"
              onClick={() => onAnswer({ allow: true, server: 'once' })}
              title={`${server}'s tools run without asking in this chat until this job is done.`}
              data-testid="permission-allow-once"
            >
              <Icon name="check" size={14} />
              Allow once
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => onAnswer({ allow: true, server: 'always' })}
              title={`${server}'s tools always run without asking in this chat.`}
              data-testid="permission-allow-always"
            >
              Always allow
            </button>
          </>
        ) : (
          <button type="button" onClick={() => onAnswer({ allow: true })} data-testid="permission-allow">
            <Icon name="check" size={14} />
            {request.risk?.once ? 'Allow once' : 'Allow'}
          </button>
        )}
        {request.canRemember && (
          <button
            type="button"
            className="secondary"
            onClick={() => onAnswer({ allow: true, remember: true })}
            data-testid="permission-allow-chat"
          >
            Allow for this chat
          </button>
        )}
        {request.browserSite && !request.mcpServer && !request.risk?.once && (
          <button
            type="button"
            className="secondary"
            title={`Allow chats to open and act on ${site} without asking. Mail, money and sign-in pages, sending a file, and clicks that buy, pay, delete or publish still ask. Remove anytime in Settings, Browser or the extension Sites tab.`}
            onClick={() => onAnswer({ allow: true, browserSite: true })}
            data-testid="permission-allow-site"
          >
            Always allow {site}
          </button>
        )}
        {request.file && (
          <button
            type="button"
            className="secondary"
            title={`Never ask again about ${r.path(request.file)}, in any chat. Settings, Recording and privacy lists these and removes them.`}
            onClick={() => onAnswer({ allow: true, always: true })}
            data-testid="permission-allow-file"
          >
            Always allow this file
          </button>
        )}
        <button
          type="button"
          className="secondary danger"
          onClick={() => onAnswer({ allow: false, message: message.trim() || undefined })}
          data-testid="permission-deny"
        >
          Deny
        </button>
      </div>
    </div>
  );
}
