// Maps Claude Agent SDK messages onto ChatEvents. Pure and stateful per session, so it can be tested
// against recorded message streams without spawning Claude Code.
import type { ChatEvent } from '../providers/types';

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export const CLAUDE_ERRORS: Record<string, string> = {
  authentication_failed:
    "Claude Code isn't signed in on this PC. Open a terminal, run `claude`, type `/login` and finish the sign-in, then send your message again.",
  oauth_org_not_allowed: "This Claude account's organization doesn't allow this sign-in method.",
  account_on_hold: 'Your Claude account is on hold. Check claude.ai for details.',
  verification_required: 'Claude needs you to verify your account. Check claude.ai.',
  billing_error: 'Claude reported a billing problem with this account.',
  rate_limit: "You've hit Claude's usage limit. Wait for it to reset, then try again.",
  overloaded: 'Claude is overloaded right now. Try again in a moment.',
  invalid_request: 'Claude rejected the request as invalid. The details are in the log.',
  model_not_found: "That model isn't available to this account. Pick another model.",
  server_error: 'Claude had a server error. Try again.',
  max_output_tokens: "Claude's reply hit the output limit and was cut off.",
  cloud_credential_error: 'The cloud provider credentials for Claude failed.',
  unknown: 'Claude reported an unknown error. The details are in the log.',
};

/**
 * Claude Code's own note on a turn that ended without an answer ("[ede_diagnostic] result_type=...").
 * It's for Claude Code's developers, and Claude Code's own app hides it too.
 */
const DIAGNOSTIC = /^\s*\[ede_diagnostic\]/;

export const CLAUDE_STOPPED = 'Claude stopped before it answered. Retry, or tell it what to do next.';
export const stoppedAfterNo = (tool: string) =>
  `Claude stopped after you said no to ${tool.replace(/^mcp__.+?__/, '')}. Tell it what to do instead.`;

/** Flattens a tool_result content value to text for display and storage. */
export function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (!isObj(b)) return '';
        if (b.type === 'text') return str(b.text) ?? '';
        if (b.type === 'image') return '[image]';
        return `[${str(b.type) ?? 'content'}]`;
      })
      .join('\n');
  }
  return content === undefined || content === null ? '' : JSON.stringify(content);
}

export class ClaudeMapper {
  /** True between a user turn being sent and its result arriving. */
  turnOpen = false;
  /** An error was already reported for the current turn. */
  turnErrored = false;
  /** The tool I said no to this turn. Claude Code can end the turn there, to wait for me. */
  declined: string | null = null;
  private totals = new Map<
    string,
    { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number }
  >();
  private context: { used: number; max: number } | null = null;
  /** Tool calls already reported denied this turn (by a permission_denied event). */
  private denied = new Set<string>();

  private markDenied(id: string): string {
    if (id) this.denied.add(id);
    return id;
  }

  map(message: unknown): ChatEvent[] {
    if (!isObj(message)) return [];
    switch (message.type) {
      case 'system':
        return this.system(message);
      case 'stream_event':
        return this.stream(message);
      case 'assistant':
        return this.assistant(message);
      case 'user':
        return this.toolResults(message);
      case 'result':
        return this.result(message);
      default:
        return [];
    }
  }

  private system(m: Json): ChatEvent[] {
    if (m.subtype === 'init') {
      return [
        {
          kind: 'session',
          providerSessionId: str(m.session_id) ?? '',
          model: str(m.model),
          credential: str(m.apiKeySource),
          version: str(m.claude_code_version),
        },
      ];
    }
    if (m.subtype === 'task_started') {
      // Ambient tasks (housekeeping, watchers) aren't activity; the SDK says to leave them out.
      if (m.ambient === true) return [];
      return [
        {
          kind: 'task',
          taskId: str(m.task_id) ?? '',
          status: 'running',
          description: str(m.description) ?? str(m.workflow_name) ?? 'Task',
          taskType: str(m.task_type),
          background: m.is_backgrounded === true,
        },
      ];
    }
    if (m.subtype === 'task_progress') {
      return [
        {
          kind: 'task',
          taskId: str(m.task_id) ?? '',
          status: 'running',
          description: str(m.description),
          lastTool: str(m.last_tool_name),
          summary: str(m.summary),
          // A subagent's work so far, when Claude Code reports it.
          ...(isObj(m.usage) && typeof m.usage.total_tokens === 'number' ? { tokens: num(m.usage.total_tokens) } : {}),
          ...(isObj(m.usage) && typeof m.usage.tool_uses === 'number' ? { toolUses: num(m.usage.tool_uses) } : {}),
        },
      ];
    }
    if (m.subtype === 'task_updated' && isObj(m.patch)) {
      const s = str(m.patch.status);
      return [
        {
          kind: 'task',
          taskId: str(m.task_id) ?? '',
          status: s === 'completed' ? 'completed' : s === 'failed' ? 'failed' : s === 'killed' ? 'stopped' : 'running',
          description: str(m.patch.description),
          background: typeof m.patch.is_backgrounded === 'boolean' ? m.patch.is_backgrounded : undefined,
        },
      ];
    }
    if (m.subtype === 'task_notification') {
      const s = str(m.status);
      return [
        {
          kind: 'task',
          taskId: str(m.task_id) ?? '',
          status: s === 'failed' ? 'failed' : s === 'stopped' ? 'stopped' : 'completed',
          summary: str(m.summary),
        },
      ];
    }
    if (m.subtype === 'background_tasks_changed' && Array.isArray(m.tasks)) {
      return [
        {
          kind: 'tasks-live',
          tasks: m.tasks
            .filter((t): t is Json => isObj(t) && t.ambient !== true && typeof t.task_id === 'string')
            .map((t) => ({
              taskId: str(t.task_id)!,
              description: str(t.description) ?? 'Task',
              taskType: str(t.task_type),
            })),
        },
      ];
    }
    if (m.subtype === 'permission_denied') {
      const type = str(m.decision_reason_type) ?? '';
      return [
        {
          kind: 'denied',
          toolUseId: this.markDenied(str(m.tool_use_id) ?? ''),
          tool: str(m.tool_name) ?? 'tool',
          reason: str(m.message) ?? str(m.decision_reason) ?? 'Denied.',
          byRule: /rule/i.test(type),
        },
      ];
    }
    return [];
  }

  private stream(m: Json): ChatEvent[] {
    if (m.parent_tool_use_id) return [];
    const ev = m.event;
    if (!isObj(ev) || ev.type !== 'content_block_delta' || !isObj(ev.delta)) return [];
    if (ev.delta.type === 'text_delta') {
      const text = str(ev.delta.text);
      return text ? [{ kind: 'text-delta', text }] : [];
    }
    return [];
  }

  private assistant(m: Json): ChatEvent[] {
    if (isObj(m.context_usage)) {
      this.context = { used: num(m.context_usage.total_tokens), max: num(m.context_usage.raw_max_tokens) };
    }
    if (m.parent_tool_use_id) return [];
    const error = str(m.error);
    if (error) {
      this.turnErrored = true;
      return [{ kind: 'error', message: CLAUDE_ERRORS[error] ?? CLAUDE_ERRORS.unknown! }];
    }
    const msg = isObj(m.message) ? m.message : {};
    const model = str(msg.model);
    const out: ChatEvent[] = [];
    const content = Array.isArray(msg.content) ? msg.content : [];
    for (const block of content) {
      if (!isObj(block)) continue;
      if (block.type === 'text') {
        const text = str(block.text) ?? '';
        if (text.trim()) out.push({ kind: 'message', text, model, providerMessageId: str(m.uuid), raw: block });
      } else if (block.type === 'tool_use') {
        out.push({
          kind: 'tool-start',
          toolUseId: str(block.id) ?? '',
          tool: str(block.name) ?? 'tool',
          input: block.input,
        });
      }
    }
    return out;
  }

  private toolResults(m: Json): ChatEvent[] {
    if (m.parent_tool_use_id) return [];
    const msg = isObj(m.message) ? m.message : {};
    if (!Array.isArray(msg.content)) return [];
    const out: ChatEvent[] = [];
    for (const block of msg.content) {
      if (isObj(block) && block.type === 'tool_result') {
        out.push({
          kind: 'tool-end',
          toolUseId: str(block.tool_use_id) ?? '',
          ok: block.is_error !== true,
          output: toolResultText(block.content),
        });
      }
    }
    return out;
  }

  private result(m: Json): ChatEvent[] {
    const out: ChatEvent[] = [];
    let input = 0;
    let output = 0;
    let cacheRead = 0;
    let cacheWrite = 0;
    let cost = 0;
    let topModel: string | undefined;
    let topOutput = -1;
    if (isObj(m.modelUsage)) {
      for (const [model, u] of Object.entries(m.modelUsage)) {
        if (!isObj(u)) continue;
        // Fresh input apart from the cache: a long chat rereads its whole context from the cache on
        // every turn, so folding cache reads into input made a day's count run into the billions.
        // The cache goes in its own fields, which the plan pacer weighs at a tenth.
        const now = {
          input: num(u.inputTokens),
          output: num(u.outputTokens),
          cacheRead: num(u.cacheReadInputTokens),
          cacheWrite: num(u.cacheCreationInputTokens),
          cost: num(u.costUSD),
        };
        const before = this.totals.get(model) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
        // Totals are cumulative per Claude Code process; a smaller number means a new process.
        const step = (k: keyof typeof now) => (now[k] >= before[k] ? now[k] - before[k] : now[k]);
        const d = {
          input: step('input'),
          output: step('output'),
          cacheRead: step('cacheRead'),
          cacheWrite: step('cacheWrite'),
          cost: step('cost'),
        };
        this.totals.set(model, now);
        input += d.input;
        output += d.output;
        cacheRead += d.cacheRead;
        cacheWrite += d.cacheWrite;
        cost += d.cost;
        if (d.output > topOutput) {
          topOutput = d.output;
          topModel = model;
        }
      }
    }
    out.push({
      kind: 'usage',
      model: topModel,
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: cacheWrite,
      costUsd: Math.max(0, cost),
      contextUsed: this.context?.used,
      contextMax: this.context?.max,
    });
    // I pressed Stop: Claude Code reports that as an error with an aborted_ reason.
    const aborted = (str(m.terminal_reason) ?? '').startsWith('aborted_');
    let isError = !aborted && (m.is_error === true || (str(m.subtype) ?? '').startsWith('error'));
    if (isError && !this.turnErrored) {
      const said = (e: unknown): e is string => typeof e === 'string' && e.trim() !== '' && !DIAGNOSTIC.test(e);
      const errors = Array.isArray(m.errors) ? m.errors.filter(said).join('\n') : '';
      const text = (said(m.result) ? m.result : '') || errors;
      if (text) out.push({ kind: 'error', message: text });
      else if (this.declined) {
        // Stopping to wait for me after I said no isn't an error.
        out.push({ kind: 'notice', text: stoppedAfterNo(this.declined) });
        isError = false;
      } else out.push({ kind: 'error', message: CLAUDE_STOPPED });
    }
    // The result's permission_denials is the full record. Read, Edit and Write calls refused by a
    // path-scoped deny rule (a .env, say) and hook denials never get a permission_denied event, so
    // they'd look like ordinary failures and go uncounted.
    if (Array.isArray(m.permission_denials))
      for (const d of m.permission_denials) {
        if (!isObj(d)) continue;
        const id = str(d.tool_use_id);
        if (!id || this.denied.has(id)) continue;
        out.push({
          kind: 'denied',
          toolUseId: id,
          tool: str(d.tool_name) ?? 'tool',
          reason: 'Blocked by a deny rule in the permission settings.',
          byRule: true,
          onlyIfUndecided: true,
        });
      }
    this.denied.clear();
    out.push({
      kind: 'done',
      reason: aborted ? 'interrupted' : (str(m.terminal_reason) ?? str(m.subtype) ?? 'done'),
      isError,
    });
    this.turnOpen = false;
    this.turnErrored = false;
    this.declined = null;
    return out;
  }
}
