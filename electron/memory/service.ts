import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { canRun, placesOnPath, Program } from '../providers/find';
import {
  getChatTool,
  proposeNoteTool,
  readNoteTool,
  searchHistoryTool,
  searchVaultTool,
  memoryEditTool,
  type AlsoHas,
  type MemoryScope,
} from './tools';
import { toolGraph } from '../graph/current';
import { READS_GRAPH, callGraphTool, projectBriefTool, type GraphToolName } from '../graph/tools';
import { vaultIs } from '../vault/kept';
import { skillsFromDb, skillsTool } from '../skills/guide';
import { type SessionKnowledge, knowledgeForChat, sessionKnowledge } from '../knowledge/chat';
import { type Op, named } from '../slices';

import { proposeSetupTool, setupStateText } from '../setup/bridge';
import { collectSetupState } from '../setup/bridge-state';
export interface ServerCommand {
  command: string;
  args: string[];
}

/** The memory tools bound to the app's database, plus how to start them as a stdio MCP server. */
export interface MemoryService {
  search(scope: MemoryScope, args: { query: string; all_projects?: boolean }): string;
  getChat(scope: MemoryScope, args: { chat_id: number; title?: string; from?: number; to?: number }): string;
  propose(scope: MemoryScope, args: { text: string }, source: string): string;
  /** get_setup_state: what is set up, without a key in it. */
  setupState(): Promise<string>;
  /** propose_setup: a pending proposal for the user to approve on a card. */
  proposeSetup(args: unknown, source: string): string;
  /** `has`: which of the other tools the asking model has, so the answer names no other. */
  searchVault(args: { query: string }, has?: AlsoHas): string;
  readNote(args: { path: string; offset?: number }): string;
  /** The knowledge graph tools (graph_map, graph_find, graph_node, project_brief). */
  graph(name: GraphToolName, args: Record<string, unknown>): Promise<string>;
  /** project_brief for a model that has no other graph tool. */
  brief(args: { project: string }): Promise<string>;
  /** skills: finds a skill for a task, or reads one. A chat gets the ones its project has. */
  skills(scope: MemoryScope, args: { query?: string; name?: string }): string;
  /** dev_knowledge: the built-in development knowledge, as this chat's project may see it. */
  knowledge(scope: MemoryScope, args: Record<string, unknown>): string;
  /** What a new session is told of it, and the way to it for a model Nightport runs the tools of. */
  sessionKnowledge(scope: MemoryScope, unheard: boolean): SessionKnowledge;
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
  /** Names each tool's work to the freeze recorder (perf-monitor.ts); the answer ends it. */
  op?: Op;
}): MemoryService {
  if (opts.vaultRoot) vaultIs(opts.db, opts.vaultRoot);
  // Asked at each session's start.
  const node = new Program(() => placesOnPath(process.platform === 'win32' ? 'node.exe' : 'node'), undefined, canRun);
  const script = new Program(() => [opts.script]);
  const serverCommand = (scope: MemoryScope, source: string): ServerCommand | null => {
    const command = node.now();
    if (!command || !script.now()) return null;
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
    search: (scope, args) => named(opts.op, 'tool:search_history', () => searchHistoryTool(opts.db, scope, args)),
    getChat: (scope, args) => named(opts.op, 'tool:get_chat', () => getChatTool(opts.db, scope, args)),
    propose: (scope, args, source) => proposeNoteTool(opts.db, scope, args, source),
    setupState: async () =>
      setupStateText(
        await collectSetupState(opts.db, { dataDir: path.dirname(opts.dbFile), vaultRoot: opts.vaultRoot ?? null }),
      ),
    proposeSetup: (args, source) => proposeSetupTool(opts.db, args, source, path.dirname(opts.dbFile)),
    searchVault: (args, has) => named(opts.op, 'tool:search_vault', () => searchVaultTool(opts.db, args, has)),
    readNote: (args) => readNoteTool(opts.db, args),
    skills: (scope, args) =>
      opts.vaultRoot
        ? skillsTool(skillsFromDb(opts.db, opts.vaultRoot, scope), args)
        : 'The Nightport folder is not set up.',
    knowledge: (scope, args) => named(opts.op, 'tool:dev_knowledge', () => knowledgeForChat(opts.db, scope, args)),
    sessionKnowledge: (scope, unheard) => sessionKnowledge(opts.db, scope, unheard),
    editMemory: (name, args) =>
      opts.vaultRoot ? memoryEditTool(opts.vaultRoot, name, args) : 'The Nightport folder is not set up.',
    graph: async (name, args) => {
      const g = READS_GRAPH.has(name) ? await toolGraph(opts.db, opts.op) : undefined;
      const r = named(opts.op, `tool:${name}`, () => callGraphTool(opts.db, name, args, g));
      return typeof r === 'string' ? r : `Error: ${r.error}`;
    },
    brief: async (args) => {
      const g = await toolGraph(opts.db, opts.op);
      return named(opts.op, 'tool:project_brief', () => projectBriefTool(opts.db, args, g, { nodes: false }));
    },
    serverCommand,
    desktopCommand: (vaultRoot) => {
      // Only for a page I opened: Node installed a moment ago counts.
      node.forgetMiss();
      const command = node.now();
      if (!command) return null;
      return { command, args: [opts.script, '--desktop', '--db', opts.dbFile, '--vault', vaultRoot] };
    },
  };
}

/** The entry to add under "mcpServers" in the Claude desktop app's claude_desktop_config.json. */
export function desktopConfigJson(cmd: ServerCommand): string {
  return JSON.stringify({ mcpServers: { switchboard: { command: cmd.command, args: cmd.args } } }, null, 2);
}
