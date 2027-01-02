// Codex's own model list, as its picker shows it: `codex app-server` answers `model/list` with the
// models this sign-in can use, each with its effort levels. Nightport only reads the list; Codex
// signs in and talks to OpenAI itself, and Nightport never touches the Codex credential.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { appFamily, endTree } from '../process-tree';
import { EFFORT_LEVELS, type EffortLevel, type ModelOption, type PlanUsage, type PlanWindow } from '../shared/types';

export interface CodexModel {
  id?: string;
  model?: string;
  displayName?: string;
  description?: string;
  hidden?: boolean;
  isDefault?: boolean;
  supportedReasoningEfforts?: { reasoningEffort?: string }[];
}

const isEffort = (e: unknown): e is EffortLevel => (EFFORT_LEVELS as readonly unknown[]).includes(e);

/** model/list rows as picker options: hidden ones left out, Codex's default first. */
export function codexModelOptions(rows: CodexModel[]): ModelOption[] {
  return rows
    .filter((m) => !m.hidden && (m.model || m.id))
    .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)))
    .map((m) => {
      const value = (m.model || m.id)!;
      const description = m.description?.trim() ?? '';
      return {
        value,
        displayName: m.displayName?.trim() || value,
        description,
        ...(m.isDefault ? { isDefault: true } : {}),
        efforts: (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort).filter(isEffort),
        // Codex's "ultra" (most thinking, and it hands parts of the job to agents) is the chat's Ultra switch.
        ...(m.supportedReasoningEfforts?.some((e) => e.reasoningEffort === 'ultra') ? { ultra: true as const } : {}),
      };
    });
}

type Ask = (method: string, params?: object) => Promise<unknown>;

/** Codex ran until it was stopped, without an answer. */
export class NoAnswerError extends Error {}

/**
 * Runs `<command> ...args` (Codex's app server), says hello, makes the requests `work` asks for,
 * one at a time, and stops it. Rejects on a JSON-RPC error, an early exit, or the timeout.
 */
export function codexAppServer<T>(
  o: { command: string; args: string[]; timeoutMs?: number; env?: Record<string, string> },
  work: (ask: Ask) => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const child = spawn(o.command, o.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      ...(o.env ? { env: o.env } : {}),
    });
    appFamily.add(child);
    const waiting = new Map<number, { ok(v: unknown): void; fail(e: Error): void }>();
    let next = 1;
    let done = false;
    let stderr = '';
    const finish = (err: Error | null, value?: T) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      endTree(child);
      for (const w of waiting.values()) w.fail(err ?? new Error('ChatGPT stopped.'));
      if (err) reject(err);
      else resolve(value as T);
    };
    const timer = setTimeout(() => finish(new NoAnswerError("ChatGPT didn't answer in time.")), o.timeoutMs ?? 20_000);
    const send = (m: object) => child.stdin!.write(`${JSON.stringify(m)}\n`);
    const ask: Ask = (method, params = {}) =>
      new Promise((ok, fail) => {
        if (done) return fail(new Error('ChatGPT stopped.'));
        const id = next++;
        waiting.set(id, { ok, fail });
        send({ id, method, params });
      });

    child.on('error', (e) => finish(e));
    child.on('exit', (code) =>
      finish(new Error(`ChatGPT stopped before answering (exit code ${code}). ${stderr.trim().slice(-300)}`.trim())),
    );
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (d: string) => {
      stderr = (stderr + d).slice(-2000);
    });
    child.stdin!.on('error', () => undefined);
    createInterface({ input: child.stdout! }).on('line', (line) => {
      let m: { id?: number; error?: { message?: string }; result?: unknown };
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.id === undefined) return; // A notification.
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.error) w.fail(new Error(`ChatGPT: ${m.error.message ?? 'error'}`));
      else w.ok(m.result);
    });
    ask('initialize', { clientInfo: { name: 'nightport', title: 'Nightport', version: '0.1.0' } })
      .then(() => {
        send({ method: 'initialized' });
        return work(ask);
      })
      .then(
        (v) => finish(null, v),
        (e: unknown) => finish(e instanceof Error ? e : new Error(String(e))),
      );
  });
}

/** Codex's model list, every page of it. */
export function listCodexModels(o: { command: string; args: string[]; timeoutMs?: number }): Promise<CodexModel[]> {
  return codexAppServer(o, async (ask) => {
    const rows: CodexModel[] = [];
    let cursor: string | null = null;
    // A few pages at most; the list is a dozen models.
    for (let page = 0; page < 10; page++) {
      const r = (await ask('model/list', cursor ? { cursor } : {})) as {
        data?: CodexModel[];
        nextCursor?: string | null;
      } | null;
      rows.push(...(r?.data ?? []));
      cursor = r?.nextCursor ?? null;
      if (!cursor) break;
    }
    return rows;
  });
}

interface CodexWindow {
  usedPercent?: number;
  windowDurationMins?: number | null;
  /** Seconds since 1970. */
  resetsAt?: number | null;
}

export interface CodexRateLimits {
  rateLimits?: { primary?: CodexWindow | null; secondary?: CodexWindow | null; planType?: string | null } | null;
}

/** The ChatGPT plan's limits as Codex reports them (account/rateLimits/read). */
export function readCodexLimits(o: {
  command: string;
  args: string[];
  timeoutMs?: number;
  env?: Record<string, string>;
}): Promise<CodexRateLimits> {
  return codexAppServer(o, async (ask) => ((await ask('account/rateLimits/read')) ?? {}) as CodexRateLimits);
}

/** Codex's limits as plan windows, named as Claude's are: the 5-hour session and the week. */
export function codexPlanUsage(r: CodexRateLimits, now = Date.now()): PlanUsage {
  const toWindow = (w: CodexWindow | null | undefined): PlanWindow | null => {
    if (!w || typeof w.usedPercent !== 'number') return null;
    const mins = w.windowDurationMins ?? 0;
    const id = mins === 300 ? 'five_hour' : mins === 10080 ? 'seven_day' : `window_${mins}`;
    const label =
      mins === 300
        ? '5-hour window'
        : mins === 10080
          ? 'Weekly'
          : mins >= 1440
            ? `${Math.round(mins / 1440)}-day window`
            : `${Math.round(mins / 60)}-hour window`;
    return {
      id,
      label,
      usedPercent: Math.max(0, Math.min(100, w.usedPercent)),
      resetsAt: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null,
    };
  };
  const windows = [toWindow(r.rateLimits?.primary), toWindow(r.rateLimits?.secondary)].filter(
    (w): w is PlanWindow => w !== null,
  );
  return {
    available: windows.length > 0,
    plan: r.rateLimits?.planType ?? null,
    windows,
    note: windows.length ? null : "ChatGPT didn't report its plan's limits.",
    checkedAt: now,
  };
}
