// My about-me and rules go into every chat as instructions, so a change to them always waits for my
// OK on a card: in every permission mode (Auto and Accept edits included), never "Always allow"
// and never "Allow for this chat". This says whether a step would change one. No Electron.
import path from 'node:path';
import { asOpened } from '../providers/read-guard';
import { stepFiles } from './made-files';

/** Nightport's own tool for changing them (Claude's name; Codex and Gemini call it update_memory). */
export const MEMORY_TOOL = 'mcp__switchboard__update_memory';

const norm = (p: string) => {
  const abs = asOpened(path.resolve(p)).split(path.sep).join('/');
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
};

/**
 * Whether a step changes one of `memoryFiles` (absolute paths): Nightport's update_memory, a file
 * tool on one of them (Claude's Write and Edit, Gemini's write_file, Codex's patch), or a command
 * that names one (a shell redirect into rules.md, say).
 */
export function touchesMemory(tool: string, input: unknown, memoryFiles: readonly string[], cwd: string): boolean {
  // Nightport's own memory tool first: it always asks, even if the list of files is ever empty.
  if (tool === MEMORY_TOOL || tool === 'update_memory') return true;
  if (!memoryFiles.length) return false;
  const targets = new Set(memoryFiles.map(norm));
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const files = [...stepFiles(tool === 'write_file' ? 'Write' : tool, input)];
  if (typeof i.path === 'string') files.push(i.path);
  if (files.some((f) => targets.has(norm(path.resolve(cwd, f))))) return true;
  const command = typeof i.command === 'string' ? i.command : Array.isArray(i.command) ? i.command.join(' ') : '';
  if (command) {
    const c = (process.platform === 'win32' ? command.toLowerCase() : command).split('\\').join('/');
    // The file's own folder and name ("memory/rules.md"), however the rest of the path is written.
    return memoryFiles.some((f) => {
      const tail = norm(f).split('/').slice(-2).join('/');
      return c.includes(tail);
    });
  }
  return false;
}
