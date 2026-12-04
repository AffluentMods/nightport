import type { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { findOnPath } from '../providers/find';
import {
  getChatTool,
  proposeNoteTool,
  readNoteTool,
  searchHistoryTool,
  searchVaultTool,
  memoryEditTool,
  type MemoryScope,
} from './tools';
import { callGraphTool, type GraphToolName } from '../graph/tools';

export interface ServerCommand {
  command: string;
  args: string[];
}

/** The memory tools bound to the app's database, plus how to start them as a stdio MCP server. */
export interface MemoryService {
  search(scope: MemoryScope, args: { query: string; all_projects?: boolean }): string;
  getChat(scope: MemoryScope, args: { chat_id: number; from?: number; to?: number }): string;
  propose(scope: MemoryScope, args: { text: string }, source: string): string;
  searchVault(args: { query: string }): string;
  readNote(args: { path: string; offset?: number }): string;
  /** The knowledge graph tools (graph_map, graph_find, graph_node, project_brief). */
  graph(name: GraphToolName, args: Record<string, unknown>): string;
  /** update_memory and save_skill: my memory and skills, changed when I ask a chat to. */
  editMemory(name: 'update_memory' | 'save_skill', args: Record<string, unknown>): string;
  /** null when the system Node or the server script is missing. */
  serverCommand(scope: MemoryScope, source: string): ServerCommand | null;
  /** The server for the Claude desktop app: vault search and reading, and save_research. */
  desktopCommand(vaultRoot: string): ServerCommand | null;
}

export function createMemoryService(opts: {
  db: DatabaseSync;
  dbFile: string;
  script: string;
  dataDir: string;
  /** The Nightport folder, for update_memory and save_skill. */
  vaultRoot?: string;
}): MemoryService {
  const node = () => findOnPath(process.platform === 'win32' ? 'node.exe' : 'node');
  const serverCommand = (scope: MemoryScope, source: string): ServerCommand | null => {
    const command = node();
    if (!command || !existsSync(opts.script)) return null;
    return {
      command,
      args: [
        opts.script,
        '--db',
        opts.dbFile,
        '--project',
        String(scope.projectId),
        ...(scope.chatId ? ['--chat', String(scope.chatId)] : []),
        '--source',
        source,
        // Codex (and Gemini's chats) can hand quick jobs to the local model too.
        '--ask-local',
        ...(opts.vaultRoot ? ['--vault', opts.vaultRoot] : []),
      ],
    };
  };
  return {
    search: (scope, args) => searchHistoryTool(opts.db, scope, args),
    getChat: (scope, args) => getChatTool(opts.db, scope, args),
    propose: (scope, args, source) => proposeNoteTool(opts.db, scope, args, source),
    searchVault: (args) => searchVaultTool(opts.db, args),
    readNote: (args) => readNoteTool(opts.db, args),
    editMemory: (name, args) =>
      opts.vaultRoot ? memoryEditTool(opts.vaultRoot, name, args) : 'The Nightport folder is not set up.',
    graph: (name, args) => {
      const r = callGraphTool(opts.db, name, args);
      return typeof r === 'string' ? r : `Error: ${r.error}`;
    },
    serverCommand,
    desktopCommand: (vaultRoot) => {
      const command = node();
      if (!command) return null;
      return { command, args: [opts.script, '--desktop', '--db', opts.dbFile, '--vault', vaultRoot] };
    },
  };
}

/** The entry to add under "mcpServers" in the Claude desktop app's claude_desktop_config.json. */
export function desktopConfigJson(cmd: ServerCommand): string {
  return JSON.stringify({ mcpServers: { switchboard: { command: cmd.command, args: cmd.args } } }, null, 2);
}
