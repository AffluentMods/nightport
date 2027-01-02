// A Codex or Gemini chat's seat on Nightport's pipe (crew-bridge.ts). Its own tool server
// (stdio-server.cjs, started by Codex or agy) comes back through the pipe with the chat's key for
// what only Nightport can do: list and message the other chats, and use the MCP servers from
// Settings, whose keys stay here. A message to another chat goes at once; a Settings tool its
// server doesn't mark read-only waits for my OK on a card in the chat. Claude does all
// of this in process. No Electron imports.
import { ASSISTANT_TOOL, ASSISTANT_TOOL_DESCRIPTION, assistantJsonSchema } from './assistant';
import { randomUUID } from 'node:crypto';
import type { ChatEvent, PermissionAnswer } from '../providers/types';
import {
  CREW_TOOLS,
  askAssistantArgs,
  huddleArgs,
  listArgs,
  messageArgs,
  queueArgs,
  remindArgs,
  renameArgs,
  scheduleArgs,
  submitArgs,
  type CrewLink,
} from './crew';
import { MEMORY_TOOL } from './memory-guard';
import { GAME_PROOF_DEF, GAME_PROOF_TOOL, proofArgs } from '../games/proof-tool';
import { GAME_RUN_TOOL, GAME_STATE_TOOL, GAME_TOOL_DEFS, gameRunArgs, gameStateArgs } from '../games/tools';
import { TEAM_GAME_DEF, TEAM_TOOL, TEAM_TOOL_DEF, teamArgs } from './team-tool';
import type { CrewBridge } from './crew-bridge';
import type { ReadingTools } from '../subscriptions/codex-reading';
import { CATALOG_FIND, CATALOG_USE, catalogToolDefs, findTools, foundText, type McpHub } from '../mcp/hub';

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
    /** The tools it reads with, for as long as it has no shell of its own. */
    private readonly reading?: () => ReadingTools | null,
  ) {}

  get address(): string {
    return this.access.bridge.address;
  }

  /** The chat's key on the pipe, made on first use; it acts as this chat only. None once closed. */
  register(): string {
    if (!this.open) return '';
    this.key ??= this.access.bridge.register(this.answered);
    return this.key;
  }

  /**
   * A tool's answer, with a line under it when another chat's message marked read now waits here
   * (said once): these models have no other way to hear of it before their turn ends.
   */
  private answered = async (tool: string, args: Record<string, unknown>, gone?: AbortSignal): Promise<string> => {
    const out = await this.call(tool, args, gone);
    if (tool === PIPE_LIST_TOOLS || tool === 'message_queue') return out;
    const note = this.access.link.tools?.nudge?.(this.chatId);
    return note ? `${out}\n\n${note}` : out;
  };

  private call = async (tool: string, args: Record<string, unknown>, gone?: AbortSignal): Promise<string> => {
    if (!this.open) throw new Error('This chat is closed.');
    if (tool === PIPE_LIST_TOOLS) {
      const tools = (await this.access.hub?.tools(this.projectId)) ?? [];
      const ctx = this.access.hub?.profileContext(this.projectId, this.chatId);
      // Past a few dozen tools (or outside a project profile's own servers) the chat searches a catalog (hub.ts).
      const defs: PipeToolDef[] = catalogToolDefs(
        tools,
        (t) => ({
          name: t.name,
          description:
            `[${t.server}] ${t.description}`.slice(0, 1000) +
            (t.readOnly ? '' : ' (the user may have to approve it on a card in the chat first.)'),
          inputSchema: t.inputSchema,
        }),
        ctx,
      );
      // The assistant's chat alone is offered its one tool.
      if (this.access.link.assistantChatId === this.chatId)
        defs.unshift({
          name: ASSISTANT_TOOL,
          description: ASSISTANT_TOOL_DESCRIPTION,
          inputSchema: assistantJsonSchema(),
        });
      // A chat on a team gets the team's work list, and no other chat does.
      const game = this.access.link.onGame?.(this.chatId) === true;
      if (this.access.link.onTeam?.(this.chatId))
        defs.unshift((game ? TEAM_GAME_DEF : TEAM_TOOL_DEF) as unknown as PipeToolDef);
      // The same for a game's project, its checks and what its work has to show.
      if (game) defs.unshift(...([...GAME_TOOL_DEFS, GAME_PROOF_DEF] as unknown as PipeToolDef[]));
      defs.unshift(...(this.reading?.()?.defs ?? []));
      return JSON.stringify(defs);
    }
    if (tool === PIPE_CALL_TOOL) {
      const reading = this.reading?.();
      if (reading?.has(args.name)) {
        const said = await reading.run(args.name as string, (args.arguments ?? {}) as Record<string, unknown>);
        if (!said.ok) throw new Error(said.text);
        return said.text;
      }
      if (args.name === ASSISTANT_TOOL) {
        const crewNow = this.access.link.tools;
        if (!crewNow?.assistant) throw new Error("Nightport's assistant isn't ready yet.");
        const input =
          args.arguments && typeof args.arguments === 'object' ? (args.arguments as Record<string, unknown>) : {};
        return crewNow.assistant(this.chatId, input);
      }
      if (args.name === TEAM_TOOL) {
        const crewNow = this.access.link.tools;
        if (!crewNow?.team) throw new Error('This chat is not on a team.');
        return crewNow.team(this.chatId, teamArgs((args.arguments ?? {}) as Record<string, unknown>));
      }
      if (args.name === GAME_PROOF_TOOL) {
        const crewNow = this.access.link.tools;
        if (!crewNow?.gameProof || !this.access.link.onGame?.(this.chatId))
          throw new Error("This chat's project is not a game.");
        return crewNow.gameProof(this.chatId, proofArgs((args.arguments ?? {}) as Record<string, unknown>));
      }
      if (args.name === GAME_STATE_TOOL || args.name === GAME_RUN_TOOL) {
        const crewNow = this.access.link.tools;
        if (!crewNow?.gameState || !crewNow.gameRun || !this.access.link.onGame?.(this.chatId))
          throw new Error("This chat's project is not a game.");
        const given = (args.arguments ?? {}) as Record<string, unknown>;
        if (args.name === GAME_STATE_TOOL) return crewNow.gameState(this.chatId, gameStateArgs(given));
        // It builds and runs the project's code, as a command would: the chat's own mode says whether that asks.
        const input = gameRunArgs(given);
        if (!this.toolsAllowed.has(GAME_RUN_TOOL)) {
          const answer = await this.ask(
            CREW_TOOLS.gameRun,
            input,
            true,
            gone,
            "Allows running this project's checks in this chat without asking, until this session restarts. Other tools and other chats still ask.",
          );
          if (!answer.allow)
            throw new Error(`the user said no to the checks.${answer.message ? ` They said: ${answer.message}` : ''}`);
          if (answer.remember) this.toolsAllowed.add(GAME_RUN_TOOL);
        }
        return crewNow.gameRun(this.chatId, input);
      }
      const inner =
        args.arguments && typeof args.arguments === 'object' ? (args.arguments as Record<string, unknown>) : {};
      if (args.name === CATALOG_FIND) {
        const tools = (await this.access.hub?.tools(this.projectId)) ?? [];
        const ctx = this.access.hub?.profileContext(this.projectId, this.chatId);
        return foundText(
          findTools(
            tools,
            typeof inner.query === 'string' ? inner.query.slice(0, 300) : '',
            typeof inner.server === 'string' ? inner.server.slice(0, 80) : undefined,
            ctx?.preferredServers,
          ),
        );
      }
      // The tool it names goes through the same check and the same card as one listed directly.
      if (args.name === CATALOG_USE) return this.settingsTool({ name: inner.name, arguments: inner.arguments }, gone);
      return this.settingsTool(args, gone);
    }
    if (tool === 'update_memory') {
      // My about-me or rules: always my OK first, never remembered (memory-guard.ts).
      if (!this.access.editMemory) throw new Error("Nightport can't change memory from this chat.");
      const answer = await this.ask(MEMORY_TOOL, args, false, gone);
      if (!answer.allow)
        throw new Error(
          `the user said no to that memory change.${answer.message ? ` They said: ${answer.message}` : ''}`,
        );
      return this.access.editMemory(args);
    }
    const crew = this.access.link.tools;
    if (!crew) throw new Error('Other chats are only reachable from a chat.');
    if (tool === 'list_chats') return crew.list(this.chatId, listArgs(args));
    if (tool === 'usage') return crew.usage(this.chatId);
    if (tool === 'remind_me') return crew.remind(this.chatId, remindArgs(args));
    if (tool === 'schedule_me') return crew.schedule(this.chatId, scheduleArgs(args));
    if (tool === 'rename_chat') return crew.rename(this.chatId, renameArgs(args));
    // Handing work in needs no card: it only records files already on disk, and never a verdict.
    if (tool === 'submit_for_review') return crew.submitForReview(this.chatId, submitArgs(args));
    if (tool === 'start_huddle') {
      // A huddle spends the other models' time and my plans: I approve each one on a card.
      const input = huddleArgs(args);
      const answer = await this.ask(CREW_TOOLS.huddle, input, false, gone);
      if (!answer.allow)
        throw new Error(`the user said no to the huddle.${answer.message ? ` They said: ${answer.message}` : ''}`);
      return crew.startHuddle(this.chatId, input);
    }
    if (tool === 'ask_assistant') {
      // Handing an MCP setup request off to Ask Nightport always asks on a card first.
      const input = askAssistantArgs(args);
      const answer = await this.ask(CREW_TOOLS.askAssistant, input, false, gone);
      if (!answer.allow)
        throw new Error(
          `The user said no to asking Ask Nightport.${answer.message ? ` They said: ${answer.message}` : ''}`,
        );
      if (!crew.askAssistant) throw new Error('Ask Nightport handoff is not available here.');
      return crew.askAssistant(this.chatId, input);
    }
    if (tool === 'message_queue') return crew.queue(this.chatId, queueArgs(args));
    if (tool !== 'message_chat') throw new Error(`Unknown tool: ${tool}`);
    return crew.message(this.chatId, messageArgs(args));
  };

  /** One tool of a Settings server: read-only ones run at once, the rest after my OK. */
  private async settingsTool(args: Record<string, unknown>, gone?: AbortSignal): Promise<string> {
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
      const answer = await this.ask(
        `mcp__${t.server}__${t.tool}`,
        input,
        !gated,
        gone,
        !gated
          ? `Allows ${t.tool} from ${t.server} in this chat without asking, until this session restarts. Other tools and other chats still ask.`
          : undefined,
      );
      if (!answer.allow)
        throw new Error(`the user said no to ${t.tool}.${answer.message ? ` They said: ${answer.message}` : ''}`);
      if (answer.remember && !gated) this.toolsAllowed.add(t.name);
    }
    const r = await hub.call(t, input, this.projectId);
    if (!r.ok) throw new Error(r.text || `${t.tool} failed.`);
    return r.text;
  }

  /** A card, for as long as the model waits for it: once its call has given up, a yes would do nothing. */
  private ask(
    tool: string,
    input: unknown,
    canRemember = true,
    gone?: AbortSignal,
    rememberSummary?: string,
  ): Promise<PermissionAnswer> {
    const requestId = randomUUID();
    if (gone?.aborted) return Promise.resolve({ allow: false });
    return new Promise((resolve) => {
      this.asking.set(requestId, resolve);
      gone?.addEventListener(
        'abort',
        () => {
          if (!this.answer(requestId, { allow: false })) return;
          this.onEvent({
            kind: 'notice',
            text: `The card for ${tool.split('__').at(-1)} went away: the model stopped waiting for it. Ask it to try again.`,
          });
        },
        { once: true },
      );
      this.onEvent({
        kind: 'permission',
        request: {
          requestId,
          toolUseId: requestId,
          tool,
          input,
          canRemember,
          ...(rememberSummary ? { rememberSummary } : {}),
        },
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
