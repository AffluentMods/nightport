// A Codex or Gemini chat's seat on Nightport's pipe (crew-bridge.ts). Its own tool server
// (stdio-server.cjs, started by Codex or agy) comes back through the pipe with the chat's key for
// what only Nightport can do: list and message the other chats, and use the MCP servers from
// Settings, whose keys stay here. A message to another chat goes at once; a Settings tool its
// server doesn't mark read-only waits for my OK on a card in the chat. Claude does all
// of this in process. No Electron imports.
import { ASSISTANT_TOOL, ASSISTANT_TOOL_DESCRIPTION } from './assistant';
import { randomUUID } from 'node:crypto';
import type { ChatEvent, PermissionAnswer } from '../providers/types';
import { huddleArgs, messageArgs, remindArgs, renameArgs, scheduleArgs, submitArgs, type CrewLink } from './crew';
import { MEMORY_TOOL } from './memory-guard';
import type { CrewBridge } from './crew-bridge';
import type { McpHub } from '../mcp/hub';

/** What a Codex or Gemini chat can reach through Nightport's pipe. */
export interface PipeAccess {
  bridge: CrewBridge;
  link: CrewLink;
  /** The MCP servers from Settings; absent when there are none to give. */
  hub?: McpHub | null;
  /** update_memory, run once I've said yes on its card. */
  editMemory?(args: Record<string, unknown>): string;
}

/** The pipe's own requests, besides the crew tools: the Settings servers' tools, and one call. */
export const PIPE_LIST_TOOLS = 'nightport/list_tools';
export const PIPE_CALL_TOOL = 'nightport/call_tool';

/** A tool definition as the tool server lists it. */
export interface PipeToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** nightport_do's arguments: an action and whatever it needs (checked by Nightport). */
const ASSISTANT_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string' },
    chat: { type: ['number', 'string'] },
    text: { type: 'string' },
    wait: { type: 'boolean' },
    project: { type: 'string' },
    model: { type: 'string' },
    title: { type: 'string' },
    folder: { type: 'string' },
    message: { type: 'string' },
    name: { type: 'string' },
    topic: { type: 'string' },
    mode: { type: 'string' },
    minutes: { type: 'number' },
    page: { type: 'string' },
  },
  required: ['action'],
};

export class ChatSeat {
  private key: string | null = null;
  private readonly asking = new Map<string, (a: PermissionAnswer) => void>();
  /** "Allow for this chat": each Settings tool by name, until the session ends. */
  private readonly toolsAllowed = new Set<string>();
  private open = true;

  constructor(
    private readonly access: PipeAccess,
    private readonly chatId: number,
    private readonly onEvent: (e: ChatEvent) => void,
    /** The chat's project: it gets the Settings servers that are for every chat or for this project. */
    private readonly projectId?: number,
  ) {}

  get address(): string {
    return this.access.bridge.address;
  }

  /** The chat's key on the pipe, made on first use; it acts as this chat only. None once closed. */
  register(): string {
    if (!this.open) return '';
    this.key ??= this.access.bridge.register(this.call);
    return this.key;
  }

  private call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
    if (!this.open) throw new Error('This chat is closed.');
    if (tool === PIPE_LIST_TOOLS) {
      const tools = (await this.access.hub?.tools(this.projectId)) ?? [];
      const defs: PipeToolDef[] = tools.map((t) => ({
        name: t.name,
        description:
          `[${t.server}] ${t.description}`.slice(0, 1000) +
          (t.readOnly ? '' : ' (the user approves each use on a card in the chat first.)'),
        inputSchema: t.inputSchema,
      }));
      // The assistant's chat alone is offered its one tool.
      if (this.access.link.assistantChatId === this.chatId)
        defs.unshift({ name: ASSISTANT_TOOL, description: ASSISTANT_TOOL_DESCRIPTION, inputSchema: ASSISTANT_SCHEMA });
      return JSON.stringify(defs);
    }
    if (tool === PIPE_CALL_TOOL) {
      if (args.name === ASSISTANT_TOOL) {
        const crewNow = this.access.link.tools;
        if (!crewNow?.assistant) throw new Error("Nightport's assistant isn't ready yet.");
        const input =
          args.arguments && typeof args.arguments === 'object' ? (args.arguments as Record<string, unknown>) : {};
        return crewNow.assistant(this.chatId, input);
      }
      return this.settingsTool(args);
    }
    if (tool === 'update_memory') {
      // My about-me or rules: always my OK first, never remembered (memory-guard.ts).
      if (!this.access.editMemory) throw new Error("Nightport can't change memory from this chat.");
      const answer = await this.ask(MEMORY_TOOL, args, false);
      if (!answer.allow)
        throw new Error(
          `the user said no to that memory change.${answer.message ? ` They said: ${answer.message}` : ''}`,
        );
      return this.access.editMemory(args);
    }
    const crew = this.access.link.tools;
    if (!crew) throw new Error('Other chats are only reachable from a chat.');
    if (tool === 'list_chats') return crew.list(this.chatId);
    if (tool === 'usage') return crew.usage(this.chatId);
    if (tool === 'remind_me') return crew.remind(this.chatId, remindArgs(args));
    if (tool === 'schedule_me') return crew.schedule(this.chatId, scheduleArgs(args));
    if (tool === 'rename_chat') return crew.rename(this.chatId, renameArgs(args));
    // Handing work in needs no card: it only records files already on disk, and never a verdict.
    if (tool === 'submit_for_review') return crew.submitForReview(this.chatId, submitArgs(args));
    if (tool === 'start_huddle') {
      // A huddle spends the other models' time and my plans: I approve each one on a card.
      const input = huddleArgs(args);
      const answer = await this.ask('mcp__switchboard__start_huddle', input, false);
      if (!answer.allow)
        throw new Error(`the user said no to the huddle.${answer.message ? ` They said: ${answer.message}` : ''}`);
      return crew.startHuddle(this.chatId, input);
    }
    if (tool !== 'message_chat') throw new Error(`Unknown tool: ${tool}`);
    return crew.message(this.chatId, messageArgs(args));
  };

  /** One tool of a Settings server: read-only ones run at once, the rest after my OK. */
  private async settingsTool(args: Record<string, unknown>): Promise<string> {
    const hub = this.access.hub;
    const name = typeof args.name === 'string' ? args.name : '';
    const input =
      args.arguments && typeof args.arguments === 'object' ? (args.arguments as Record<string, unknown>) : {};
    const t = hub ? await hub.find(name, this.projectId) : null;
    if (!hub || !t) throw new Error(`There's no tool named ${name} (the servers in Settings may have changed).`);
    // My browser's steps and Android's go to Nightport's rule each time, never remembered here.
    const gated = t.server === 'browser' || t.server === 'android_device';
    // Android's reading tools go to that rule too: on a phone on USB even looking asks.
    if ((!t.readOnly || t.server === 'android_device') && (gated || !this.toolsAllowed.has(t.name))) {
      const answer = await this.ask(`mcp__${t.server}__${t.tool}`, input, !gated);
      if (!answer.allow)
        throw new Error(`the user said no to ${t.tool}.${answer.message ? ` They said: ${answer.message}` : ''}`);
      if (answer.remember && !gated) this.toolsAllowed.add(t.name);
    }
    const r = await hub.call(t, input, this.projectId);
    if (!r.ok) throw new Error(r.text || `${t.tool} failed.`);
    return r.text;
  }

  private ask(tool: string, input: unknown, canRemember = true): Promise<PermissionAnswer> {
    const requestId = randomUUID();
    return new Promise((resolve) => {
      this.asking.set(requestId, resolve);
      this.onEvent({
        kind: 'permission',
        request: { requestId, toolUseId: requestId, tool, input, canRemember },
      });
    });
  }

  /** My answer to one of its cards; false when the card isn't this seat's. */
  answer(requestId: string, answer: PermissionAnswer): boolean {
    const resolve = this.asking.get(requestId);
    if (!resolve) return false;
    this.asking.delete(requestId);
    this.onEvent({ kind: 'permission-resolved', requestId, toolUseId: requestId, allowed: answer.allow });
    resolve(answer);
    return true;
  }

  /** Every waiting card is answered no (Stop, the session closing). */
  declineAll(): void {
    for (const id of [...this.asking.keys()]) this.answer(id, { allow: false });
  }

  close(): void {
    this.open = false;
    this.declineAll();
    if (this.key) this.access.bridge.unregister(this.key);
    this.key = null;
  }
}
