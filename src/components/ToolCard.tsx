import { createContext, useContext, useState } from 'react';
import { readToolDetail, redactToolInput } from '../../electron/shared/find-text';
import type { HistoryItem, ToolDecision } from '../../electron/shared/types';
import { useRevealed } from '../chat/find';
import { useRedactor } from '../recording';
import { stepsWords, toolWords } from '../words';
import { failureReason } from './failureReason';
import { Icon } from './Icon';
import { plainStepSummary } from './chat20/aiPermissions';
import { LiveStepsContext } from './chat20/StepsCard';

type ToolItem = Extract<HistoryItem, { type: 'tool' }>;
type Input = Record<string, unknown>;

/** What a step's buttons can do outside the card: open a file (or show it in its folder). */
export interface StepFiles {
  open(path: string, reveal?: boolean): void;
  /** Its right-click menu: open in Nightport, save a copy, copy, show in folder. */
  menu?(e: React.MouseEvent, path: string): void;
}

export const StepFilesContext = createContext<StepFiles | null>(null);

/** Tools that write a file, whose path is worth opening right from the chat. */
const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const FILE_TOOLS = new Set([...WRITES, 'Read']);

const fileOf = (tool: string, input: unknown): string => {
  if (!FILE_TOOLS.has(tool)) return '';
  const i = asInput(input);
  return s(i.file_path) || s(i.notebook_path);
};

const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

/** A button that copies, and says so for a moment. */
function CopyButton({ text, label, iconOnly }: { text: string; label: string; iconOnly?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  return (
    <button
      type="button"
      className={`ghost small${iconOnly ? ' icon-only' : ''}`}
      onClick={copy}
      aria-label={iconOnly ? (copied ? 'Copied' : label) : undefined}
      title={copied ? 'Copied' : label}
    >
      <Icon name={copied ? 'check' : 'copy'} size={14} />
      {!iconOnly && (copied ? 'Copied' : label)}
    </button>
  );
}

/** Open, show in its folder, and copy what's worth copying: the command, the file, the output. */
function StepActions({ item, shownFile }: { item: ToolItem; shownFile: string }) {
  const files = useContext(StepFilesContext);
  const i = asInput(item.input);
  const file = fileOf(item.tool, item.input);
  const body =
    item.tool === 'Bash'
      ? { label: 'Copy command', text: s(i.command) }
      : item.tool === 'Write'
        ? { label: 'Copy content', text: s(i.content) }
        : item.tool === 'Edit'
          ? { label: 'Copy new text', text: s(i.new_string) }
          : null;
  return (
    <div className="step-actions">
      {file && files && (
        <>
          <button type="button" className="ghost small" onClick={() => files.open(file)} title={`Open ${shownFile}`}>
            <Icon name="external" size={14} />
            Open
          </button>
          <button
            type="button"
            className="ghost small"
            onClick={() => files.open(file, true)}
            title={`Show ${baseName(shownFile)} in its folder`}
          >
            <Icon name="folder" size={14} />
            Show in folder
          </button>
        </>
      )}
      {file && <CopyButton text={file} label="Copy path" />}
      {body?.text && <CopyButton text={body.text} label={body.label} />}
      {item.result && <CopyButton text={item.result} label="Copy output" />}
    </div>
  );
}

const asInput = (v: unknown): Input => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Input) : {});
const s = (v: unknown) => (typeof v === 'string' ? v : '');

/** A long path keeps its last few parts, which say what the file is: "...\artifacts\notes.md". */
export function shortPath(p: string, max = 60): string {
  if (p.length <= max) return p;
  const parts = p.split(/[\\/]/);
  const sep = p.includes('\\') ? '\\' : '/';
  for (let keep = Math.min(3, parts.length - 1); keep >= 1; keep--) {
    const tail = parts.slice(-keep).join(sep);
    if (tail.length + 4 <= max || keep === 1) return `...${sep}${tail}`;
  }
  return p;
}

/** What a team's lead did with the work list, in one line. */
function teamWorkSummary(i: Input): string {
  const task = typeof i.task === 'number' ? ` task ${i.task}` : '';
  switch (i.action) {
    case 'list':
      return 'read it';
    case 'hand_out': {
      const tasks = Array.isArray(i.tasks) ? (i.tasks as Input[]) : [i];
      return `hand out ${tasks.map((t) => s(asInput(t).title)).join(', ')}`;
    }
    case 'send_back':
      return `send back${task}: ${s(i.note).split('\n')[0]}`;
    case 'job':
      return `${s(i.name)}${typeof i.to === 'number' ? ` for chat ${i.to}` : ''}`;
    default:
      return `${s(i.action)}${task}`;
  }
}

export function toolSummary(tool: string, raw: unknown): string {
  const i = asInput(raw);
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return s(i.command);
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
      return shortPath(s(i.file_path));
    case 'NotebookEdit':
      return shortPath(s(i.notebook_path));
    case 'Glob':
      return s(i.pattern);
    case 'Grep':
      return s(i.pattern) + (s(i.path) ? ` in ${s(i.path)}` : '');
    case 'WebFetch':
      return s(i.url);
    case 'WebSearch':
      return s(i.query);
    case 'Task':
    case 'Agent':
      return s(i.description);
    case 'Workflow':
      // Its script starts with what it is for; the script itself says little in one line.
      return s(i.name) || (/\bdescription:\s*(['"`])(.+?)\1/.exec(s(i.script))?.[2] ?? 'several agents');
    case 'TodoWrite':
      return Array.isArray(i.todos) ? `${i.todos.length} items` : '';
    case 'mcp__switchboard__message_chat':
      return /^\d+$/.test(s(i.to)) ? `chat ${s(i.to)}${s(i.title) ? ` ("${s(i.title)}")` : ''}` : s(i.to);
    case 'mcp__switchboard__start_helper':
      return s(i.task).split('\n')[0] ?? '';
    case 'mcp__switchboard__team_work':
      return teamWorkSummary(i);
    case 'mcp__switchboard__run_game_checks':
      return Array.isArray(i.checks) && i.checks.length ? i.checks.map(s).join(', ') : 'all but package';
    case 'mcp__switchboard__game_proof':
      if (i.action === 'ask') return `to show: ${s(i.title)}`;
      if (i.action === 'show') return `${Number(i.ask)}: ${s(i.file) || "can't be shown here"}`;
      return i.action === 'judge'
        ? `${Number(i.ask)} ${i.holds === true ? 'holds' : "doesn't hold"}`
        : 'all that is open';
    default: {
      const first = Object.values(i).find((v) => typeof v === 'string');
      return typeof first === 'string' ? first : '';
    }
  }
}

const DECISIONS: Record<ToolDecision, string | null> = {
  auto: null,
  allowed: 'Allowed',
  denied: 'Denied',
  rule_denied: 'Blocked by rule',
};

function DiffLines({ before, after }: { before: string; after: string }) {
  // A new file has no "before": no empty removed line at its top.
  return (
    <pre className="diff">
      {(before === '' ? [] : before.split('\n')).map((l, i) => (
        <div key={`b${i}`} className="del">
          - {l}
        </div>
      ))}
      {(after === '' ? [] : after.split('\n')).map((l, i) => (
        <div key={`a${i}`} className="add">
          + {l}
        </div>
      ))}
    </pre>
  );
}

/** The part of a tool call worth showing before it runs: the full command, or the edit as a diff. */
export function ToolDetails({ tool, input }: { tool: string; input: unknown }) {
  const i = asInput(input);
  if (tool === 'Bash' || tool === 'PowerShell' || tool === 'Shell')
    return <pre className="tool-io">{s(i.command)}</pre>;
  if (tool === 'Read') return <pre className="tool-io">{readToolDetail(i)}</pre>;
  if (tool === 'Edit') return <DiffLines before={s(i.old_string)} after={s(i.new_string)} />;
  if (tool === 'MultiEdit' && Array.isArray(i.edits)) {
    return (
      <>
        {(i.edits as Input[]).map((e, n) => (
          <DiffLines key={n} before={s(e.old_string)} after={s(e.new_string)} />
        ))}
      </>
    );
  }
  if (tool === 'Write') return <DiffLines before="" after={s(i.content)} />;
  if (tool === 'ExitPlanMode' && s(i.plan)) return <pre className="tool-io">{s(i.plan)}</pre>;
  // What Claude would send to another chat, or hand a helper: the whole text, as it will arrive.
  if (tool === 'mcp__switchboard__message_chat') return <pre className="tool-io">{s(i.text)}</pre>;
  if (tool === 'mcp__switchboard__start_helper') return <pre className="tool-io">{s(i.task)}</pre>;
  return <pre className="tool-io">{JSON.stringify(input, null, 2)}</pre>;
}

const COLLAPSED_LINES = 20;

export function stepLabel(tool: string): string {
  const builtIn = /^mcp__switchboard__([a-z0-9_]+)$/.exec(tool)?.[1];
  if (!builtIn) return tool;
  if (builtIn === 'team_work') return 'Team tasks';
  return builtIn.charAt(0).toUpperCase() + builtIn.slice(1).replaceAll('_', ' ');
}

export function stepFailed(item: Pick<ToolItem, 'decision' | 'ok'>) {
  return item.ok === false && !item.decision.endsWith('denied');
}

export function ToolCard({ item }: { item: ToolItem }) {
  const rec = useRedactor();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  useRevealed(
    (key) => key === `t:${item.id}`,
    () => {
      setOpen(true);
      setAll(true);
    },
  );
  const displayInput = redactToolInput(rec, item.input);
  const displayResult = item.result === null ? null : rec.on ? rec.text(item.result) : item.result;
  const summary = toolSummary(item.tool, displayInput);
  const decision = DECISIONS[item.decision];
  const status = item.decision.endsWith('denied')
    ? 'Stopped'
    : item.ok === null
      ? 'Running'
      : item.ok
        ? 'Done'
        : 'Failed';
  const lines = (open ? (displayResult ?? '') : '').split('\n');
  const shown = all ? lines : lines.slice(0, COLLAPSED_LINES);
  // A file the step wrote or edited: Diff and Open right on the card, without unfolding it first.
  const files = useContext(StepFilesContext);
  const wrote = item.tool === 'Write' || item.tool === 'Edit' || item.tool === 'MultiEdit';
  const rawFile = fileOf(item.tool, item.input);
  const shownFile = rawFile ? rec.path(rawFile) : '';
  const file = wrote ? rawFile : null;
  const partial = !open || (displayResult !== null && lines.length > COLLAPSED_LINES && !all);

  return (
    <div
      className={`tool-card ${stepFailed(item) ? 'failed' : ''}`}
      data-testid={`tool-${item.toolUseId ?? item.id}`}
      data-tid={item.id}
      data-find-partial={partial ? '1' : undefined}
    >
      <div className="tool-head-row">
        <button type="button" className="tool-head" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="chevron" aria-hidden="true">
            <Icon name="chevronRight" size={14} />
          </span>
          <span className="tool-name" title={item.tool}>
            {stepLabel(item.tool)}
          </span>
          <span className="tool-summary">{summary}</span>
          {decision && <span className={`badge decision-${item.decision}`}>{decision}</span>}
          <span className={`tool-status s-${status.toLowerCase()}`}>
            {status === 'Running' && <span className="dot busy" aria-hidden="true" />}
            {status === 'Done' && <Icon name="check" size={13} />}
            {status === 'Failed' && <Icon name="x" size={13} />}
            {status}
          </span>
        </button>
        {file && (
          <span className="tool-quick">
            <button
              type="button"
              className="ghost small"
              aria-pressed={open}
              onClick={() => setOpen(true)}
              title="Show what changed"
              data-testid="tool-quick-diff"
            >
              Diff
            </button>
            {files && (
              <button
                type="button"
                className="ghost small"
                onClick={() => files.open(file)}
                title={`Open ${shownFile}`}
                data-testid="tool-quick-open"
              >
                Open
              </button>
            )}
          </span>
        )}
      </div>
      {open && (
        <div className="tool-body">
          {stepLabel(item.tool) !== item.tool && <div className="tool-file-path">{item.tool}</div>}
          <StepActions item={item} shownFile={shownFile} />
          {wrote && shownFile && <div className="tool-file-path">{shownFile}</div>}
          <details className="permission-exact" open={item.tool !== 'Bash' && item.tool !== 'PowerShell'}>
            <summary>
              {item.tool === 'Bash' || item.tool === 'PowerShell' ? 'Show the exact command' : 'Details'}
            </summary>
            <ToolDetails tool={item.tool} input={displayInput} />
          </details>
          {displayResult !== null && (
            <>
              <div className="small-label">Output</div>
              <pre className="tool-io">{shown.join('\n')}</pre>
              {lines.length > COLLAPSED_LINES && (
                <button type="button" className="ghost small" onClick={() => setAll(!all)}>
                  {all ? 'Show less' : `Show all ${lines.length} lines`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A run of steps between two pieces of writing, folded into one quiet line as in Claude's app
 * ("Searched the web, read a web page ›"). While one is running, the line says what it's doing.
 * Open, it lists each step's card.
 */
export function ToolGroup({ items }: { items: ToolItem[] }) {
  const liveToolIds = useContext(LiveStepsContext);
  const [open, setOpen] = useState(false);
  const [onlyFailures, setOnlyFailures] = useState(false);
  const rec = useRedactor();
  useRevealed(
    (key) => items.some((i) => `t:${i.id}` === key),
    () => {
      setOnlyFailures(false);
      setOpen(true);
    },
  );
  // While the current turn is running, StepsCard renders its live steps in one bordered card.
  // Once the turn finishes, liveToolIds clears and this group shows the folded one-line summary.
  if (liveToolIds && items.length > 0 && items.every((i) => liveToolIds.has(i.id))) return null;
  const running = items.find((i) => i.ok === null && !i.decision.endsWith('denied'));
  const problems = items.filter(stepFailed);
  const failed = problems.length;
  const last = problems.at(-1);
  const reason = failureReason(last?.result);
  const filtered = onlyFailures && failed > 0;
  const completed = items.filter((i) => i.ok === true);
  const blocked = items.filter((i) => i.decision === 'rule_denied').length;
  const refused = items.filter((i) => i.decision === 'denied').length;
  const words = stepsWords(completed.map((i) => i.tool));
  const plain = plainStepSummary(items);
  const text = running
    ? toolWords(running.tool)
    : failed > 0
      ? plain
      : !completed.length
        ? 'Activity'
        : items.length > 1 && plain.includes('changed')
          ? plain
          : words.length > 64
            ? plain
            : words;
  return (
    <div
      className={`tool-group ${open ? 'open' : ''}`}
      data-testid="tool-group"
      data-tids={items.map((i) => i.id).join(' ')}
    >
      <button
        type="button"
        className="tool-group-head"
        aria-expanded={open && !filtered}
        onClick={() => {
          setOnlyFailures(false);
          setOpen(filtered || !open);
        }}
        title={
          open && !filtered ? 'Hide the steps' : `Show the ${items.length === 1 ? 'step' : `${items.length} steps`}`
        }
      >
        {running && <span className="dot busy" aria-hidden="true" />}
        <span className="tool-group-text">{text}</span>
        {failed > 0 && (open || failed > 1) && <span className="tool-group-note is-danger">{failed} failed</span>}
        {blocked > 0 && <span className="tool-group-note">{blocked} blocked by a rule</span>}
        {refused > 0 && <span className="tool-group-note">{refused} not allowed</span>}
        <span className="chevron" aria-hidden="true">
          <Icon name="chevronRight" size={14} />
        </span>
      </button>
      {last && (!open || filtered) && (
        <button
          type="button"
          className="step-problem"
          aria-expanded={open && filtered}
          onClick={() => {
            setOpen(!(open && filtered));
            setOnlyFailures(true);
          }}
        >
          <Icon name="x" size={14} />
          <strong>{stepLabel(last.tool)}</strong>
          <span>{reason && !rec.on ? reason.slice(0, 240) : 'Step failed'}</span>
          <small>{open && filtered ? 'Hide failures' : failed === 1 ? 'Inspect failure' : 'Inspect failures'}</small>
        </button>
      )}
      {open && (
        <div className="tool-group-body">
          {(filtered ? problems : items).map((item) => (
            <ToolCard key={item.id} item={item} />
          ))}
        </div>
      )}
      <FileCards items={items} />
    </div>
  );
}

/**
 * The files these steps wrote, as cards that stay in view (Claude's app shows what it made the same
 * way): open, show in its folder, copy what was written.
 */
function FileCards({ items }: { items: ToolItem[] }) {
  const files = useContext(StepFilesContext);
  const rec = useRedactor();
  const written = new Map<string, ToolItem>();
  for (const item of items) {
    const file = WRITES.has(item.tool) && item.ok === true ? fileOf(item.tool, item.input) : '';
    if (file) written.set(file, item);
  }
  if (written.size === 0 || !files) return null;
  return (
    <ul className="file-cards" aria-label="Files written">
      {[...written].slice(-6).map(([file, item]) => {
        const content = item.tool === 'Write' ? s(asInput(item.input).content) : '';
        const shownFile = rec.path(file);
        const shownName = baseName(shownFile);
        return (
          <li key={file} className="file-card" data-testid="file-card" onContextMenu={(e) => files.menu?.(e, file)}>
            <button
              type="button"
              className="file-card-open"
              onClick={() => files.open(file)}
              title={`Open ${shownFile}`}
            >
              <Icon name="file" size={16} />
              <span className="file-card-text">
                <span className="file-card-name">{shownName}</span>
                <span className="file-card-path">
                  {item.tool === 'Write' ? 'Written' : 'Edited'}: {shortPath(shownFile, 48)}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="ghost small icon-only"
              onClick={() => files.open(file, true)}
              aria-label={`Show ${shownName} in its folder`}
              title="Show in folder"
            >
              <Icon name="folder" size={15} />
            </button>
            <CopyButton
              text={content || file}
              label={content ? `Copy what's in ${shownName}` : `Copy the path of ${shownName}`}
              iconOnly
            />
          </li>
        );
      })}
    </ul>
  );
}
