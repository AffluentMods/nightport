// A project's 00_Human_Rules folder holds what only the person decides: the product's vision, its
// design tokens, the files and screens no one may touch. Every model reads it and none changes it:
// a step that would is refused outright, in every permission mode, with no card to say yes on.
// The person edits those files in Nightport (the card drawer) or in their own editor. No Electron.
import path from 'node:path';
import { HUMAN_RULES_DIR, inHumanRules } from '../cards/model';

export { HUMAN_RULES_DIR, inHumanRules };

/** What a model is told when its step is refused. */
export const HUMAN_RULES_REFUSAL = `${HUMAN_RULES_DIR} is read-only for models: only the person changes it. Read it and follow it, and tell them what you would change instead.`;

/** Tools that only look. Anything else that names a path in the folder is taken as a change. */
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'read_file', 'read_note', 'search_vault']);
const READ_NAME = /^(read|get|list|search|view|stat|glob|grep|find|open|show|fetch|describe)([_A-Z-]|$)/;

/** The last part of a tool's name: `mcp__files__read_file` is `read_file`. */
const leaf = (tool: string) => tool.split('__').pop() ?? tool;

const isRead = (tool: string) => READ_TOOLS.has(tool) || READ_NAME.test(leaf(tool));

const PATH_KEYS = [
  'file_path',
  'notebook_path',
  'path',
  'target',
  'target_file',
  'TargetFile',
  'destination',
  'dest',
  'new_path',
  'old_path',
  'source',
  'to',
  'from',
];

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

/** Every path a step names, as given. */
function namedPaths(input: unknown): string[] {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const out: string[] = [];
  for (const k of PATH_KEYS) {
    const v = str(i[k]);
    if (v) out.push(v);
  }
  if (Array.isArray(i.paths)) for (const p of i.paths) if (str(p)) out.push(p as string);
  // Codex's patch: every change counts, a delete too.
  if (Array.isArray(i.changes))
    for (const c of i.changes) {
      const p = c && typeof c === 'object' ? str((c as Record<string, unknown>).path) : null;
      if (p) out.push(p);
    }
  return out;
}

/** Commands that only show a file or a folder. */
const READ_COMMANDS = new Set([
  'cat',
  'type',
  'get-content',
  'gc',
  'ls',
  'dir',
  'get-childitem',
  'gci',
  'head',
  'tail',
  'less',
  'more',
  'grep',
  'rg',
  'findstr',
  'select-string',
  'wc',
  'tree',
  'stat',
  'bat',
]);

/**
 * Whether a command that names the folder only reads: one plain reading command, with nothing
 * chained, piped or redirected. Anything else is taken as a change, since a shell can write in
 * more ways than can be listed.
 */
export function readsOnly(command: string): boolean {
  const c = command.trim();
  if (!c || /[>|;&`\n\r]|\$\(/.test(c)) return false;
  const first = (c.split(/\s+/)[0] ?? '').toLowerCase().replace(/\.exe$/, '');
  return READ_COMMANDS.has(first);
}

/**
 * Whether a step would change something in a 00_Human_Rules folder: a file tool on a path inside
 * one (Claude's Write and Edit, Gemini's write_file, Codex's patch, a tool server's file tool), or
 * a command that names the folder and is more than a plain read.
 */
export function changesHumanRules(tool: string, input: unknown, cwd: string): boolean {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const command =
    str(i.command) ?? str(i.CommandLine) ?? (Array.isArray(i.command) ? i.command.map(String).join(' ') : null);
  if (command) return command.toLowerCase().includes(HUMAN_RULES_DIR.toLowerCase()) && !readsOnly(command);
  if (isRead(tool)) return false;
  return namedPaths(input).some((p) => inHumanRules(path.resolve(cwd, p)));
}
