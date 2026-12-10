import { useState } from 'react';
import type { PermissionRequest } from '../../electron/shared/types';
import { ToolDetails, toolSummary } from './ToolCard';
import { Icon } from './Icon';

interface Props {
  request: PermissionRequest;
  providerName: string;
  cwd: string;
  onAnswer(answer: { allow: boolean; message?: string; remember?: boolean; always?: boolean }): void;
}

/** The crew tools say what they'd do in words: whom a message goes to, or that a helper starts. */
function crewTitle(tool: string, input: unknown): string | null {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const to = typeof i.to === 'string' ? i.to : '';
  if (tool === 'mcp__switchboard__message_chat')
    return `send this to ${/^\d+$/.test(to) ? `chat ${to}` : to === 'codex' ? 'Codex (ChatGPT)' : to || 'another chat'}${i.wait === false ? '' : ' and wait for its answer'}`;
  if (tool === 'mcp__switchboard__start_helper')
    return 'start a helper on your helper account, in its own worktree, with this task';
  if (tool === 'mcp__switchboard__start_huddle') {
    const who = Array.isArray(i.with) && i.with.length ? i.with.join(' and ') : 'the other models';
    return i.mode === 'plan'
      ? `ask the others to plan: a huddle it leads, with fresh ${who}, once this turn ends, on this brief; no changes until the plan is agreed, then it does the work`
      : `ask the others: a huddle it leads, with fresh ${who}, once this turn ends, on this brief`;
  }
  return null;
}

export function PermissionCard({ request, providerName, cwd, onAnswer }: Props) {
  const [message, setMessage] = useState('');
  const summary = toolSummary(request.tool, request.input);
  const crew = crewTitle(request.tool, request.input);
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
            {providerName} wants to {crew}
          </span>
        ) : (
          <span>
            {providerName} wants to use <strong>{request.tool}</strong>
            {summary && (
              <span className="muted"> on {summary.length > 80 ? `${summary.slice(0, 80)}...` : summary}</span>
            )}
          </span>
        )}
      </div>
      {request.description && <div className="muted">{request.description}</div>}
      <ToolDetails tool={request.tool} input={request.input} />
      <div className="small-label">
        {/* The folder's own name; its whole path is a hover away, not a line of the card. */}
        Working folder:{' '}
        <span className="mono" title={cwd}>
          {cwd
            .replace(/[\\/]+$/, '')
            .split(/[\\/]/)
            .pop() || cwd}
        </span>
      </div>
      <input
        className="text-input"
        placeholder={`Tell ${providerName} why, if you deny (optional)`}
        value={message}
        maxLength={2000}
        onChange={(e) => setMessage(e.target.value)}
        data-testid="permission-message"
      />
      <div className="permission-actions">
        <button type="button" onClick={() => onAnswer({ allow: true })} data-testid="permission-allow">
          <Icon name="check" size={14} />
          Allow
        </button>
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
        {request.file && (
          <button
            type="button"
            className="secondary"
            title={`Never ask again about ${request.file}, in any chat. Settings, Deny rules lists these and removes them.`}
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
