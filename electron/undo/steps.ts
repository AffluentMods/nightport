// Which copy a step of an AI needs before it: of the files a file tool names, or one more look before a command.
import path from 'node:path';
import { stepFiles } from '../chat/made-files';
import { commandOf } from '../shared/risk';

export type StepNeeds = { files: string[] } | 'look' | null;

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** The files of a patch step, those it deletes too: undo needs them, and the Files panel doesn't (made-files.ts). */
const patchFiles = (input: unknown): string[] => {
  const { changes } = record(input);
  return Array.isArray(changes)
    ? changes.map((c) => record(c).path).filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    : [];
};

/** `cwd`: where the step runs, for a path that isn't a whole one. */
export function stepNeeds(tool: string, input: unknown, cwd: string): StepNeeds {
  const files = tool === 'Patch' ? patchFiles(input) : stepFiles(tool, input);
  if (files.length) return { files: files.map((f) => path.resolve(cwd, f)) };
  return commandOf(input).trim() ? 'look' : null;
}

/** Gemini's question about a file names it as `path`, under agy's own name for the tool: as the step undo knows. */
export function askedStep(tool: string, input: unknown): { tool: string; input: unknown } {
  const { path: file } = record(input);
  return typeof file === 'string' && /^(?:write|edit|replace|create|delete|move|rename)/.test(tool)
    ? { tool: 'Patch', input: { changes: [{ path: file }] } }
    : { tool, input };
}

/** The files a patch in Codex's own form names, each once: also where one is moved to. */
export function patchNames(patch: string): string[] {
  const names = [...patch.matchAll(/^\s*\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)\s*$/gm)];
  return [...new Set(names.map((m) => m[1]!))];
}

/** One step for Nightport. `session` is Codex's conversation: a helper of its own has another one. */
export interface HookStep extends Record<string, unknown> {
  tool: string;
  input: Record<string, unknown>;
  cwd: string;
  session: string;
  /** Codex's own id of the step: the parts of one with very many files share it. */
  id: string;
  /** The rest of a step with very many files. */
  more?: true;
}

/** The pipe takes 64 KB at once. */
const FILES = 200;
/** As much of a command goes along: enough to know it again once it runs (codex-hook.ts). */
export const ASKED_CHARS = 200;

/** What Codex tells its hook before a step, as what Nightport needs to know of it: names, never what is written. */
export function hookSteps(said: unknown): HookStep[] {
  const { tool_name, tool_input, cwd, session_id, tool_use_id } = record(said);
  const command = commandOf(tool_input);
  if (typeof tool_name !== 'string' || typeof cwd !== 'string' || !command.trim()) return [];
  const base = {
    cwd,
    session: typeof session_id === 'string' ? session_id : '',
    id: typeof tool_use_id === 'string' ? tool_use_id : '',
  };
  const files = tool_name === 'apply_patch' ? patchNames(command) : [];
  if (!files.length) return [{ ...base, tool: 'Shell', input: { command: command.slice(0, ASKED_CHARS) } }];
  const out: HookStep[] = [];
  for (let i = 0; i < files.length; i += FILES)
    out.push({
      ...base,
      ...(i ? { more: true as const } : {}),
      tool: 'Patch',
      input: { changes: files.slice(i, i + FILES).map((f) => ({ path: path.resolve(cwd, f) })) },
    });
  return out;
}
