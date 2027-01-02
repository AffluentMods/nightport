const COMMANDS = new Set(['Bash', 'PowerShell', 'Shell']);
/** Claude's and ChatGPT's file tools, and what Gemini calls its own. */
const WRITES = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Patch',
  'write_to_file',
  'write_file',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

/** What a question is about, for the one line of a notification. The card in the chat has the rest. */
export function askedFor(tool: string): string {
  if (COMMANDS.has(tool)) return 'wants to run a command';
  if (WRITES.has(tool)) return 'wants to change a file';
  return `wants to use ${tool.replace(/^mcp__(.+?)__(.+)$/, '$2 ($1)')}`;
}
