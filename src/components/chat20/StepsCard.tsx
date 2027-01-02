import { createContext, useState } from 'react';
import { startWithCapital } from '../../../electron/shared/sentence';
import type { ChatPlan, HistoryItem, PlanStep } from '../../../electron/shared/types';
import { Button } from '../../ui';
import { Icon } from '../Icon';
import { isPlainTestCommand } from './aiPermissions';

export type ToolItem = Extract<HistoryItem, { type: 'tool' }>;

/**
 * Active-turn tool ids currently rendered inside the live StepsCard.
 * ToolGroup reads this so the active turn appears as one calm bordered StepsCard
 * while running, then folds back to the one-line ToolGroup once the answer finishes.
 */
export const LiveStepsContext = createContext<ReadonlySet<number> | null>(null);

export interface StepRow {
  key: string;
  title: string;
  detail: string | null;
  state: 'done' | 'current' | 'upcoming' | 'failed';
  action?: 'changes' | 'look';
}

export interface StepsModel {
  rows: StepRow[];
  /** Number of leading done rows that should fold when total rows exceed 7. */
  foldableDoneCount: number;
  /** Additional truncated steps reported by the AI beyond MAX_PLAN_STEPS. */
  extraLeft: number;
  /** True when rows came from an explicit AI plan (TodoWrite / todo_list / ACP plan). */
  fromPlan: boolean;
}

const BOOKKEEPING_TOOLS = new Set(['TodoWrite', 'update_steps', 'TaskCreate', 'TaskUpdate']);
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'view_file', 'list_dir', 'find_by_name', 'grep_search']);
const SEARCH_TOOLS = new Set(['Glob', 'Grep', 'find_by_name', 'grep_search']);
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Patch']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'Shell']);
const WEB_TOOLS = new Set(['WebSearch', 'WebFetch', 'search_web', 'read_url_content']);

function isTestCommand(tool: ToolItem): boolean {
  if (!SHELL_TOOLS.has(tool.tool)) return false;
  const input = tool.input && typeof tool.input === 'object' ? (tool.input as Record<string, unknown>) : {};
  const cmd = typeof input.command === 'string' ? input.command : '';
  return isPlainTestCommand(cmd);
}

function normPathKey(p: string): string {
  const unified = p.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return /^[a-zA-Z]:/.test(unified) ? unified.toLowerCase() : unified;
}

function filePathOf(tool: ToolItem): string {
  const input = tool.input && typeof tool.input === 'object' ? (tool.input as Record<string, unknown>) : {};
  if (typeof input.file_path === 'string' && input.file_path) return input.file_path;
  if (typeof input.notebook_path === 'string' && input.notebook_path) return input.notebook_path;
  if (typeof input.path === 'string' && input.path) return input.path;
  return '';
}

function patchCountOf(tool: ToolItem): number {
  const input = tool.input && typeof tool.input === 'object' ? (tool.input as Record<string, unknown>) : {};
  if (Array.isArray(input.changes) && input.changes.length > 0) return input.changes.length;
  return 1;
}

function failReason(items: readonly ToolItem[]): string {
  if (items.some((i) => i.decision === 'rule_denied')) return 'blocked by a rule';
  if (items.some((i) => i.decision === 'denied')) return 'not allowed';
  return 'failed';
}

const isFailedTool = (t: ToolItem): boolean => t.ok === false || t.decision.endsWith('denied');

/** Extracts plan steps from a TodoWrite or update_steps tool call when present in history. */
function planFromTool(tool: ToolItem): PlanStep[] | null {
  if (!tool.input || typeof tool.input !== 'object') return null;
  const rec = tool.input as Record<string, unknown>;
  if (tool.tool === 'TodoWrite' && Array.isArray(rec.todos)) {
    const out: PlanStep[] = [];
    for (const raw of rec.todos) {
      if (!raw || typeof raw !== 'object') continue;
      const t = raw as Record<string, unknown>;
      const text = typeof t.content === 'string' ? t.content.trim() : '';
      if (!text) continue;
      const status =
        t.status === 'completed' || t.status === 'in_progress' || t.status === 'pending' ? t.status : 'pending';
      const doing = typeof t.activeForm === 'string' && t.activeForm.trim() ? t.activeForm.trim() : null;
      out.push({ text, doing, status });
    }
    return out.length ? out : null;
  }
  if (tool.tool === 'update_steps' && Array.isArray(rec.steps)) {
    const out: PlanStep[] = [];
    for (const raw of rec.steps) {
      if (!raw || typeof raw !== 'object') continue;
      const t = raw as Record<string, unknown>;
      const text =
        typeof t.title === 'string'
          ? t.title.trim()
          : typeof t.content === 'string'
            ? t.content.trim()
            : typeof t.text === 'string'
              ? t.text.trim()
              : '';
      if (!text) continue;
      const status =
        t.status === 'completed' || t.status === 'done'
          ? 'completed'
          : t.status === 'in_progress'
            ? 'in_progress'
            : 'pending';
      out.push({ text, doing: null, status });
    }
    return out.length ? out : null;
  }
  return null;
}

/** Summarizes a set of real tool calls into one truthful plain-language detail line. */
function summarizeToolsForStep(tools: readonly ToolItem[]): { detail: string | null; changedFiles: boolean } {
  if (tools.length === 0) return { detail: null, changedFiles: false };

  const readFiles = new Set<string>();
  let unnamedReads = 0;
  const failedReads: ToolItem[] = [];
  const failedSearches: ToolItem[] = [];

  const writtenFiles = new Set<string>();
  let unnamedWrites = 0;
  const failedWrites: ToolItem[] = [];

  let commandsOk = 0;
  const failedCommands: ToolItem[] = [];
  let testsPassed = false;
  let testsFailed = false;
  let testsRunning = false;

  let webOk = 0;
  const failedWeb: ToolItem[] = [];
  const failedOther: ToolItem[] = [];

  for (const t of tools) {
    const failed = isFailedTool(t);
    if (READ_TOOLS.has(t.tool)) {
      if (failed) {
        if (SEARCH_TOOLS.has(t.tool)) failedSearches.push(t);
        else failedReads.push(t);
      } else if (t.ok === true) {
        const p = filePathOf(t);
        if (p) readFiles.add(normPathKey(p));
        else unnamedReads++;
      }
    } else if (WRITE_TOOLS.has(t.tool)) {
      if (failed) {
        failedWrites.push(t);
      } else if (t.ok === true) {
        const p = filePathOf(t);
        if (p) writtenFiles.add(normPathKey(p));
        else unnamedWrites += patchCountOf(t);
      }
    } else if (SHELL_TOOLS.has(t.tool)) {
      if (isTestCommand(t)) {
        if (t.ok === true) testsPassed = true;
        else if (failed) testsFailed = true;
        else testsRunning = true;
      } else if (failed) {
        failedCommands.push(t);
      } else if (t.ok === true) {
        commandsOk++;
      }
    } else if (WEB_TOOLS.has(t.tool)) {
      if (failed) failedWeb.push(t);
      else if (t.ok === true) webOk++;
    } else if (failed) {
      failedOther.push(t);
    }
  }

  const changedCount = writtenFiles.size + unnamedWrites;
  const readCount = readFiles.size + unnamedReads;
  const parts: string[] = [];

  if (changedCount > 0) parts.push(`Changed ${changedCount === 1 ? '1 file' : `${changedCount} files`}`);
  if (failedWrites.length > 0) {
    const wCount = failedWrites.length;
    parts.push(`Could not change ${wCount === 1 ? '1 file' : `${wCount} files`} (${failReason(failedWrites)})`);
  }

  if (testsFailed) parts.push('Tests failed');
  else if (testsPassed) parts.push('Tests passed');
  else if (testsRunning) parts.push('Running tests');

  if (commandsOk > 0) parts.push(commandsOk === 1 ? 'Ran 1 command' : `Ran ${commandsOk} commands`);
  if (failedCommands.length > 0) {
    const cCount = failedCommands.length;
    parts.push(
      cCount === 1 ? `1 command ${failReason(failedCommands)}` : `${cCount} commands ${failReason(failedCommands)}`,
    );
  }

  if (readCount > 0 && changedCount === 0 && !testsPassed && !testsFailed && commandsOk === 0) {
    parts.push(`Looked at ${readCount === 1 ? '1 file' : `${readCount} files`}`);
  } else if (readCount > 0 && parts.length === 0) {
    parts.push(`Looked at ${readCount === 1 ? '1 file' : `${readCount} files`}`);
  }
  if (failedReads.length > 0) {
    const rCount = failedReads.length;
    parts.push(`Could not read ${rCount === 1 ? '1 file' : `${rCount} files`} (${failReason(failedReads)})`);
  }
  if (failedSearches.length > 0) {
    const sCount = failedSearches.length;
    parts.push(
      sCount === 1 ? `1 search ${failReason(failedSearches)}` : `${sCount} searches ${failReason(failedSearches)}`,
    );
  }

  if (webOk > 0 && changedCount === 0) {
    parts.push(webOk === 1 ? 'Checked 1 web page' : `Checked ${webOk} web pages`);
  }
  if (failedWeb.length > 0) {
    const wbCount = failedWeb.length;
    parts.push(`Could not check ${wbCount === 1 ? '1 web page' : `${wbCount} web pages`} (${failReason(failedWeb)})`);
  }

  if (failedOther.length > 0) {
    parts.push(
      failedOther.length === 1
        ? `1 step ${failReason(failedOther)}`
        : `${failedOther.length} steps ${failReason(failedOther)}`,
    );
  }

  return {
    detail: parts.length ? parts.join(', ') : null,
    changedFiles: changedCount > 0,
  };
}

/**
 * Pairs real tool calls from the current turn with the AI's plan steps WITHOUT guessing:
 * 1. Uses recorded `plan.toolSteps` (captured in TaskBoard at exact `tool-start` time), or
 * 2. Uses explicit `TodoWrite` / `update_steps` timeline markers in `turnTools`.
 * When neither recorded map nor markers attribute a tool, it is NOT guessed onto a step (that step
 * gets no second line rather than a wrong one).
 */
function assignToolsToPlanSteps(
  turnTools: readonly ToolItem[],
  finalSteps: readonly PlanStep[],
  toolSteps?: Readonly<Record<string, number>>,
): ToolItem[][] {
  const buckets: ToolItem[][] = finalSteps.map(() => []);
  if (finalSteps.length === 0) return buckets;

  const hasRecorded = Boolean(toolSteps && Object.keys(toolSteps).length > 0);
  if (hasRecorded && toolSteps) {
    for (const t of turnTools) {
      if (BOOKKEEPING_TOOLS.has(t.tool)) continue;
      const idx = t.toolUseId ? toolSteps[t.toolUseId] : undefined;
      if (typeof idx === 'number' && idx >= 0 && idx < buckets.length) {
        buckets[idx]!.push(t);
      }
    }
    return buckets;
  }

  const byTitle = new Map<string, number>();
  finalSteps.forEach((s, idx) => byTitle.set(s.text.toLowerCase(), idx));

  const hasPlanMarkers = turnTools.some((t) => planFromTool(t) !== null);
  if (hasPlanMarkers) {
    let activeIdx = -1;
    for (const t of turnTools) {
      const snap = planFromTool(t);
      if (snap) {
        const cur = snap.find((s) => s.status === 'in_progress');
        if (cur && byTitle.has(cur.text.toLowerCase())) {
          activeIdx = byTitle.get(cur.text.toLowerCase())!;
        } else {
          activeIdx = -1;
        }
        continue;
      }
      if (BOOKKEEPING_TOOLS.has(t.tool)) continue;
      if (activeIdx >= 0 && activeIdx < buckets.length) {
        buckets[activeIdx]!.push(t);
      }
    }
    return buckets;
  }

  // Neither recorded toolSteps nor plan timeline markers: never guess which step owned a tool.
  return buckets;
}

type ToolKind = 'read' | 'write' | 'test' | 'shell' | 'web' | 'other';

function toolKindOf(t: ToolItem): ToolKind {
  if (READ_TOOLS.has(t.tool)) return 'read';
  if (WRITE_TOOLS.has(t.tool)) return 'write';
  if (SHELL_TOOLS.has(t.tool)) return isTestCommand(t) ? 'test' : 'shell';
  if (WEB_TOOLS.has(t.tool)) return 'web';
  return 'other';
}

function buildRowsWithoutPlan(turnTools: readonly ToolItem[], pendingCount: number): StepRow[] {
  const real = turnTools.filter((t) => !BOOKKEEPING_TOOLS.has(t.tool));
  if (real.length === 0) return [];

  // Group consecutive tools of the same plain category (except test/shell calls with different status).
  const groups: { kind: ToolKind; items: ToolItem[] }[] = [];
  for (const t of real) {
    const kind = toolKindOf(t);
    const prev = groups.at(-1);
    const canMerge =
      prev &&
      prev.kind === kind &&
      (kind === 'read' ||
        kind === 'write' ||
        kind === 'web' ||
        (kind === 'shell' && t.ok !== null && prev.items.every((x) => x.ok !== null)));
    if (canMerge) prev.items.push(t);
    else groups.push({ kind, items: [t] });
  }

  return groups.map((g, idx) => {
    const isLast = idx === groups.length - 1;
    const running = g.items.some((i) => i.ok === null && !i.decision.endsWith('denied'));
    const failedItems = g.items.filter(isFailedTool);
    const okItems = g.items.filter((i) => i.ok === true);
    const waitingHere = pendingCount > 0 && (running || (isLast && !g.items.every((i) => i.ok === true)));

    const state: StepRow['state'] = waitingHere
      ? 'current'
      : running
        ? 'current'
        : okItems.length === 0 && failedItems.length > 0
          ? 'failed'
          : 'done';

    if (g.kind === 'read') {
      const okPaths = new Set<string>();
      let unnamedOk = 0;
      for (const it of okItems) {
        const p = filePathOf(it);
        if (p) okPaths.add(normPathKey(p));
        else unnamedOk++;
      }
      const okCount = okPaths.size + unnamedOk;

      const allPaths = new Set<string>();
      let unnamedAll = 0;
      for (const it of g.items) {
        const p = filePathOf(it);
        if (p) allPaths.add(normPathKey(p));
        else unnamedAll++;
      }
      const totalCount = allPaths.size + unnamedAll;

      if (running || waitingHere) {
        return {
          key: `g-${g.items[0]!.id}`,
          title: `Looking at ${totalCount === 1 ? '1 file' : `${totalCount} files`}`,
          detail: waitingHere ? 'Waiting for your answer below' : null,
          state,
          action: waitingHere ? 'look' : undefined,
        };
      }
      if (okCount === 0 && failedItems.length > 0) {
        const allSearch = failedItems.every((i) => SEARCH_TOOLS.has(i.tool));
        return {
          key: `g-${g.items[0]!.id}`,
          title: allSearch
            ? 'Could not search files'
            : `Could not look at ${totalCount === 1 ? '1 file' : `${totalCount} files`}`,
          detail: startWithCapital(failReason(failedItems)),
          state: 'failed',
        };
      }
      return {
        key: `g-${g.items[0]!.id}`,
        title: `Looked at ${okCount === 1 ? '1 file' : `${okCount} files`}`,
        detail:
          failedItems.length > 0
            ? `${failedItems.length} ${failedItems.length === 1 ? 'read' : 'reads'} ${failReason(failedItems)}`
            : null,
        state: 'done',
      };
    }

    if (g.kind === 'write') {
      const savedPaths = new Set<string>();
      let unnamedSaved = 0;
      for (const it of okItems) {
        const p = filePathOf(it);
        if (p) savedPaths.add(normPathKey(p));
        else unnamedSaved += patchCountOf(it);
      }
      const savedCount = savedPaths.size + unnamedSaved;

      const attemptedPaths = new Set<string>();
      let unnamedAttempted = 0;
      for (const it of g.items) {
        const p = filePathOf(it);
        if (p) attemptedPaths.add(normPathKey(p));
        else unnamedAttempted += patchCountOf(it);
      }
      const attemptedCount = attemptedPaths.size + unnamedAttempted;

      if (running || waitingHere) {
        return {
          key: `g-${g.items[0]!.id}`,
          title: `Changing ${attemptedCount === 1 ? '1 file' : `${attemptedCount} files`}`,
          detail: waitingHere ? 'Waiting for your answer below' : null,
          state,
          action: waitingHere ? 'look' : savedCount > 0 ? 'changes' : undefined,
        };
      }
      if (savedCount === 0 && failedItems.length > 0) {
        return {
          key: `g-${g.items[0]!.id}`,
          title: `Could not change ${attemptedCount === 1 ? '1 file' : `${attemptedCount} files`}`,
          detail: startWithCapital(failReason(failedItems)),
          state: 'failed',
        };
      }
      return {
        key: `g-${g.items[0]!.id}`,
        title: `Changed ${savedCount === 1 ? '1 file' : `${savedCount} files`}`,
        detail:
          failedItems.length > 0
            ? `${failedItems.length} ${failedItems.length === 1 ? 'change' : 'changes'} ${failReason(failedItems)}`
            : null,
        state: 'done',
        action: savedCount > 0 ? 'changes' : undefined,
      };
    }

    if (g.kind === 'test') {
      const failed = failedItems.length > 0;
      return {
        key: `g-${g.items[0]!.id}`,
        title: waitingHere
          ? 'Check that it works'
          : running
            ? 'Running the tests'
            : failed
              ? failedItems.some((i) => i.decision.endsWith('denied'))
                ? 'Did not run the tests'
                : 'Ran the tests: failed'
              : 'Ran the tests: passed',
        detail: waitingHere
          ? 'Waiting for your answer below'
          : failed && failedItems.some((i) => i.decision.endsWith('denied'))
            ? startWithCapital(failReason(failedItems))
            : null,
        state,
        action: waitingHere ? 'look' : undefined,
      };
    }

    if (g.kind === 'shell') {
      const okCount = okItems.length;
      if (waitingHere) {
        return {
          key: `g-${g.items[0]!.id}`,
          title: 'Run a command',
          detail: 'Waiting for your answer below',
          state: 'current',
          action: 'look',
        };
      }
      if (running) {
        return {
          key: `g-${g.items[0]!.id}`,
          title: 'Running a command',
          detail: null,
          state: 'current',
        };
      }
      if (okCount === 0 && failedItems.length > 0) {
        return {
          key: `g-${g.items[0]!.id}`,
          title: failedItems.length === 1 ? 'Could not run command' : `Could not run ${failedItems.length} commands`,
          detail: startWithCapital(failReason(failedItems)),
          state: 'failed',
        };
      }
      return {
        key: `g-${g.items[0]!.id}`,
        title: okCount === 1 ? 'Ran a command' : `Ran ${okCount} commands`,
        detail:
          failedItems.length > 0
            ? `${failedItems.length} ${failedItems.length === 1 ? 'command' : 'commands'} ${failReason(failedItems)}`
            : null,
        state: 'done',
      };
    }

    if (g.kind === 'web') {
      const okCount = okItems.length;
      if (running || waitingHere) {
        return {
          key: `g-${g.items[0]!.id}`,
          title: 'Searching the web',
          detail: waitingHere ? 'Waiting for your answer below' : null,
          state,
          action: waitingHere ? 'look' : undefined,
        };
      }
      if (okCount === 0 && failedItems.length > 0) {
        return {
          key: `g-${g.items[0]!.id}`,
          title:
            failedItems.length === 1 ? 'Could not check web page' : `Could not check ${failedItems.length} web pages`,
          detail: startWithCapital(failReason(failedItems)),
          state: 'failed',
        };
      }
      return {
        key: `g-${g.items[0]!.id}`,
        title: okCount === 1 ? 'Searched the web' : `Checked ${okCount} web sources`,
        detail:
          failedItems.length > 0
            ? `${failedItems.length} web ${failedItems.length === 1 ? 'request' : 'requests'} ${failReason(failedItems)}`
            : null,
        state: 'done',
      };
    }

    const label = g.items[0]!.tool.replace(/^mcp__[^_]+__/, '').replace(/_/g, ' ');
    return {
      key: `g-${g.items[0]!.id}`,
      title: running
        ? `Working on ${label}`
        : okItems.length === 0 && failedItems.length > 0
          ? `Could not use ${label}`
          : `Used ${label}`,
      detail: waitingHere
        ? 'Waiting for your answer below'
        : failedItems.length > 0
          ? startWithCapital(failReason(failedItems))
          : null,
      state,
      action: waitingHere ? 'look' : undefined,
    };
  });
}

/**
 * Pure builder for the live 2.0 StepsCard:
 * - Uses the AI's own list (Claude TodoWrite / update_steps, Codex todo_list, ACP plan) when given,
 *   paired ONLY with real tools recorded for each step (never guessing).
 * - Falls back to plain-word rows from actual tool calls when no list exists, with NO future rows.
 * - Counts only succeeded writes/reads/web calls and distinct read files; reports refused/failed honestly.
 * - Completed plan steps always show the check mark; any earlier failed tool appears in the second line.
 * - Folds leading completed rows when total rows exceed 7.
 */
export function buildStepsModel({
  turnTools,
  plan,
  busy,
  pendingCount,
}: {
  turnTools: readonly ToolItem[];
  plan: ChatPlan | null;
  busy: boolean;
  pendingCount: number;
}): StepsModel {
  let planSteps: PlanStep[] | null = plan && plan.steps.length > 0 ? plan.steps : null;
  let extraLeft = plan?.left ?? 0;

  if (!planSteps) {
    for (let i = turnTools.length - 1; i >= 0; i--) {
      const parsed = planFromTool(turnTools[i]!);
      if (parsed && parsed.length > 0) {
        planSteps = parsed;
        extraLeft = 0;
        break;
      }
    }
  }

  let rows: StepRow[];
  let fromPlan = false;

  if (planSteps && planSteps.length > 0) {
    fromPlan = true;
    const buckets = assignToolsToPlanSteps(turnTools, planSteps, plan?.toolSteps);
    const activeIdx = planSteps.findIndex((s) => s.status === 'in_progress');
    const waitTargetIdx =
      pendingCount > 0 ? (activeIdx >= 0 ? activeIdx : planSteps.findIndex((s) => s.status !== 'completed')) : -1;

    rows = planSteps.map((step, idx) => {
      const stats = summarizeToolsForStep(buckets[idx] ?? []);
      const isWaiting = pendingCount > 0 && idx === waitTargetIdx;
      // Completed plan steps always keep the done check mark (never a red cross because an earlier search failed).
      const state: StepRow['state'] =
        step.status === 'completed' ? 'done' : step.status === 'in_progress' || isWaiting ? 'current' : 'upcoming';

      const detail = isWaiting
        ? 'Waiting for your answer below'
        : (stats.detail ??
          (step.status === 'in_progress' && busy && step.doing && step.doing !== step.text ? step.doing : null));

      const action: StepRow['action'] = isWaiting ? 'look' : stats.changedFiles ? 'changes' : undefined;

      return {
        key: `p-${idx}-${step.id ?? step.text}`,
        title: step.text,
        detail,
        state,
        action,
      };
    });
  } else {
    rows = buildRowsWithoutPlan(turnTools, pendingCount);
  }

  // More than 7 rows: fold leading completed rows into a single "N steps done" toggle row.
  let foldableDoneCount = 0;
  if (rows.length > 7) {
    let leadingDone = 0;
    while (leadingDone < rows.length && rows[leadingDone]!.state === 'done') leadingDone++;
    const needToHide = rows.length - 6; // keep <= 7 rows total including the folded summary row
    if (leadingDone >= 2) {
      foldableDoneCount = Math.min(leadingDone, Math.max(2, needToHide));
    }
  }

  return { rows, foldableDoneCount, extraLeft, fromPlan };
}

/**
 * The 2.0 live steps card (d-chat): one calm bordered card showing real steps, their states,
 * plain-word details from actual tool calls, "See changes" and "Look" buttons, and automatic
 * folding of completed rows when there are more than 7 steps.
 */
export function StepsCard({
  model,
  onOpenChanges,
  onLookAtQuestion,
}: {
  model: StepsModel;
  onOpenChanges(): void;
  onLookAtQuestion(): void;
}) {
  const [showFolded, setShowFolded] = useState(false);
  if (model.rows.length === 0) return null;

  const foldedCount = showFolded ? 0 : model.foldableDoneCount;
  const visibleRows = foldedCount > 0 ? model.rows.slice(foldedCount) : model.rows;

  return (
    <section
      className="chat20-steps-card"
      aria-label="Steps in this turn"
      data-testid="steps-card"
      data-from-plan={model.fromPlan ? 'true' : 'false'}
    >
      <ol className="chat20-steps-list">
        {model.foldableDoneCount > 0 && (
          <li className="chat20-step-row is-fold">
            <button
              type="button"
              className="chat20-step-fold-btn"
              aria-expanded={showFolded}
              onClick={() => setShowFolded((v) => !v)}
              data-testid="steps-fold-toggle"
            >
              <span className="chat20-step-mark is-done" aria-hidden="true">
                <Icon name="check" size={13} />
              </span>
              <span className="chat20-step-fold-label">
                {showFolded
                  ? `Hide ${model.foldableDoneCount} finished steps`
                  : `${model.foldableDoneCount} steps done`}
              </span>
              <Icon name={showFolded ? 'chevronDown' : 'chevronRight'} size={14} />
            </button>
          </li>
        )}
        {visibleRows.map((row) => (
          <li key={row.key} className={`chat20-step-row is-${row.state}`} data-testid="step-row" data-state={row.state}>
            <span
              className={`chat20-step-mark is-${row.state}`}
              role="img"
              aria-label={
                row.state === 'done'
                  ? 'Done'
                  : row.state === 'failed'
                    ? 'Failed'
                    : row.state === 'current'
                      ? 'Working'
                      : 'Coming up'
              }
            >
              {row.state === 'done' && <Icon name="check" size={13} />}
              {row.state === 'failed' && <Icon name="x" size={13} />}
              {row.state === 'current' && <span className="chat20-step-ring" aria-hidden="true" />}
              {row.state === 'upcoming' && <span className="chat20-step-dot" aria-hidden="true" />}
            </span>
            <div className="chat20-step-body">
              <div className="chat20-step-title">{row.title}</div>
              {row.detail && <div className="chat20-step-detail">{row.detail}</div>}
            </div>
            {row.action === 'changes' && (
              <Button kind="plain" size="sm" onClick={onOpenChanges} testId="step-see-changes">
                See changes
              </Button>
            )}
            {row.action === 'look' && (
              <button type="button" className="chat20-step-link" onClick={onLookAtQuestion} data-testid="step-look">
                Look
              </button>
            )}
          </li>
        ))}
        {model.extraLeft > 0 && (
          <li className="chat20-step-row is-upcoming">
            <span className="chat20-step-mark is-upcoming" aria-hidden="true">
              <span className="chat20-step-dot" />
            </span>
            <div className="chat20-step-body">
              <div className="chat20-step-detail">
                +{model.extraLeft} more {model.extraLeft === 1 ? 'step' : 'steps'}
              </div>
            </div>
          </li>
        )}
      </ol>
    </section>
  );
}
