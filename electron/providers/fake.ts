// Scripted provider for tests and UI work. Only used in unpackaged builds with
// SWITCHBOARD_FAKE_PROVIDERS=1. Behavior is keyed on words in the prompt:
//   "run"    asks permission for a Bash command, then reports the result
//   ".env"   tries to read .env and is stopped by the deny rules
//   "slow"   streams for a long time (for interrupt tests)
//   "delete by command: a.txt, b.txt" has a command take those away in its folder, without asking
//     ("delete by command slowly: a.txt": and works on for a while after)
//   "secret" replies with a fake API key (for redaction tests)
//   "make an artifact" writes notes.md and mockup.html into the chat's artifacts folder
//   "birthday card page" writes index.html into its folder, and says nothing of an address
//   "what do you know about me" replies with what it was told at the start (memory, skills)
//   "background job" starts a background shell task that keeps going until it's stopped
//   "subagent" runs a foreground subagent task that ends with the turn
//   "read the obsidian settings" tries the vault's .obsidian and is stopped by the vault's rule
//   "hand in the design doc" saves artifacts/design.md and hands it in with submit_for_review
//   "hand in the build" saves a playtest screenshot and hands in a build with its checks (one fails)
//   "hand out: the map in maps; the lights in maps after 1" (a team's lead) puts those on the work list;
//     its builders report on each ("hard": stuck at first, "long": takes a while), and it accepts what
//     comes back, all but a task "with me". A task that is "shown" has to compile and to feel right first
//   "accept task 1" (a team's lead) accepts it
//   a line 'call team_work: {json}' (or run_game_checks, game_proof, Write, Bash) is one step with just that input, in a
//     task's brief as well. Bash asks on a card and runs nothing; one that is refused ends the turn with a report of it
//   the Skills page skill writer brief: answers with a real SKILL.md (an edit adds one rule)
//   anything else: echoes the prompt back, streamed in pieces, naming any attached files
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { rulePath } from '../vault/rules';
import { SKILL_WRITER_MARK } from '../vault/skill-writer';
import { runTier2Tool } from './tier2';
import type {
  ChatPermissionMode,
  EffortLevel,
  ExternalSession,
  ClaudeCatalog,
  ModelOption,
  AccountUsage,
  PlanUsage,
  ProviderId,
  RewindPreview,
} from '../shared/types';
import type {
  ChatEvent,
  ImportedTurn,
  PermissionAnswer,
  Provider,
  ProviderSession,
  SendAttachment,
  StartOptions,
} from './types';

import {
  CREW_TOOLS,
  type CrewLink,
  askAssistantArgs,
  listArgs,
  messageArgs,
  queueArgs,
  scheduleArgs,
  submitArgs,
} from '../chat/crew';
import { teamArgs } from '../chat/team-tool';
import { proofArgs } from '../games/proof-tool';
import { gameRunArgs } from '../games/tools';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A 1x1 PNG, for a stand-in playtest screenshot. */
const FAKE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** The "design sample" reply: the parts a real answer has, to see them styled. */
const DESIGN_SAMPLE = [
  "It's the ID of a Reddit **app** you register on your account. You find it at **reddit.com/prefs/apps**: create an app of type `script`, and the client ID is the short string under the app's name.",
  'Before going down that road, test the no-credentials route. Reddit still serves public listings as JSON (add `.json` to the URL), about 10 requests a minute:',
  '```python\nimport requests\nr = requests.get("https://www.reddit.com/r/androidapps/new.json?limit=5",\n                 headers={"User-Agent": "sample-watch/test"}, timeout=20)\nprint(r.status_code, len(r.json()["data"]["children"]))\n```',
  '- **200 and 5 posts:** switching from `.rss` to `.json` is a small change, and no keys are needed.\n- **403 or 429:** Reddit blocks that too, and the approval form is the only route.',
  'Sources: [Reddit API keys: your options](https://example.com/reddit-keys) and [How to get a Reddit API key](https://example.com/reddit-howto).',
].join('\n\n');

/** Without the line Nightport adds about a skill that fits: a real model reads it and doesn't pass it on. */
const withoutHint = (text: string) => text.replace(/\n\n\(Nightport: [\s\S]*$/, '');

export class FakeSession implements ProviderSession {
  private interrupted = false;
  private answers = new Map<string, (a: PermissionAnswer) => void>();
  private isAlive = true;
  readonly sent: { text: string; messageId: string; attachments: SendAttachment[]; ultraOnce: boolean }[] = [];
  model: string | null;
  effort: EffortLevel | null;
  ultra: boolean;
  mode: ChatPermissionMode;

  constructor(
    readonly opts: StartOptions,
    private readonly providerId: ProviderId,
    private readonly crew?: CrewLink,
  ) {
    this.model = opts.model ?? null;
    this.effort = opts.effort ?? null;
    this.ultra = opts.ultra ?? false;
    this.mode = opts.permissionMode;
    setTimeout(() => {
      this.emit({
        kind: 'session',
        providerSessionId: opts.resume ?? opts.newSessionId ?? randomUUID(),
        model: this.model ?? 'fake-large',
        credential: 'fake',
        version: 'fake-1',
      });
    }, 0);
  }

  get alive(): boolean {
    return this.isAlive;
  }

  private emit(e: ChatEvent): void {
    this.opts.onEvent(e);
  }

  private attachments: SendAttachment[] = [];

  send(text: string, messageId: string, attachments: SendAttachment[] = [], ultraOnce = false): void {
    this.sent.push({ text, messageId, attachments, ultraOnce });
    this.attachments = attachments;
    this.interrupted = false;
    void this.script(text.toLowerCase(), text);
  }

  private async stream(text: string, chunk = 6, delay = 15): Promise<boolean> {
    for (let i = 0; i < text.length; i += chunk) {
      if (this.interrupted) return false;
      this.emit({ kind: 'text-delta', text: text.slice(i, i + chunk) });
      await sleep(delay);
    }
    return true;
  }

  /** 'simulate a long chat' fills it, /compact empties it again. */
  private contextUsed = 6400;

  private finish(reason = 'completed'): void {
    this.emit({
      kind: 'usage',
      model: this.model ?? 'fake-large',
      inputTokens: 120,
      outputTokens: 30,
      costUsd: 0.0012,
      contextUsed: this.contextUsed,
      contextMax: 200000,
    });
    this.emit({ kind: 'done', reason, isError: false });
  }

  private async reply(text: string, chunk?: number): Promise<void> {
    const complete = await this.stream(text, chunk);
    if (!complete) {
      this.finish('interrupted');
      return;
    }
    this.emit({ kind: 'message', text, model: this.model ?? 'fake-large', providerMessageId: randomUUID() });
    this.finish();
  }

  /**
   * A crew tool, as Claude Code runs it: message_chat at once (it's on the allowed list),
   * start_helper after my OK on the card.
   */
  private async crewCall(
    tool:
      | 'list_chats'
      | 'message_chat'
      | 'message_queue'
      | 'start_helper'
      | 'start_huddle'
      | 'usage'
      | 'remind_me'
      | 'schedule_me'
      | 'rename_chat'
      | 'submit_for_review'
      | 'ask_assistant',
    input: Record<string, unknown>,
  ): Promise<void> {
    const toolUseId = `toolu_${randomUUID()}`;
    const name = `mcp__switchboard__${tool}`;
    this.emit({ kind: 'tool-start', toolUseId, tool: name, input });
    let answer: PermissionAnswer = { allow: true };
    if (tool === 'start_helper' || tool === 'start_huddle' || tool === 'ask_assistant') {
      const requestId = randomUUID();
      answer = await new Promise<PermissionAnswer>((resolve) => {
        this.answers.set(requestId, resolve);
        this.emit({ kind: 'permission', request: { requestId, toolUseId, tool: name, input, canRemember: true } });
      });
      this.emit({ kind: 'permission-resolved', requestId, toolUseId, allowed: answer.allow });
    }
    if (!answer.allow || !this.crew?.tools || this.opts.scope.chatId === undefined) {
      this.emit({ kind: 'tool-end', toolUseId, ok: false, output: `Denied: ${answer.message ?? ''}` });
      await this.reply("Understood, I didn't send it.");
      return;
    }
    try {
      const out =
        tool === 'list_chats'
          ? await this.crew.tools.list(this.opts.scope.chatId, listArgs(input))
          : tool === 'message_chat'
            ? await this.crew.tools.message(this.opts.scope.chatId, messageArgs(input))
            : tool === 'message_queue'
              ? this.crew.tools.queue(this.opts.scope.chatId, queueArgs(input))
              : tool === 'usage'
                ? await this.crew.tools.usage(this.opts.scope.chatId)
                : tool === 'remind_me'
                  ? this.crew.tools.remind(this.opts.scope.chatId, input as { minutes: number; text: string })
                  : tool === 'schedule_me'
                    ? this.crew.tools.schedule(this.opts.scope.chatId, scheduleArgs(input))
                    : tool === 'rename_chat'
                      ? this.crew.tools.rename(this.opts.scope.chatId, input as { title: string })
                      : tool === 'submit_for_review'
                        ? await this.crew.tools.submitForReview(this.opts.scope.chatId, submitArgs(input))
                        : tool === 'start_helper'
                          ? await this.crew.tools.startHelper(this.opts.scope.chatId, input as { task: string })
                          : tool === 'ask_assistant'
                            ? this.crew.tools.askAssistant!(this.opts.scope.chatId, askAssistantArgs(input))
                            : this.crew.tools.startHuddle(this.opts.scope.chatId, input as { topic: string });
      this.emit({ kind: 'tool-end', toolUseId, ok: true, output: out });
      await this.reply(
        tool === 'message_chat'
          ? `Codex answered: ${out.startsWith('<chat_reply') ? (out.split('\n').at(-2) ?? '') : out}`
          : tool === 'list_chats' ||
              tool === 'message_queue' ||
              tool === 'usage' ||
              tool === 'remind_me' ||
              tool === 'schedule_me' ||
              tool === 'rename_chat' ||
              tool === 'submit_for_review' ||
              tool === 'ask_assistant'
            ? out
            : tool === 'start_helper'
              ? 'The helper is on it.'
              : 'Asked the others; the huddle starts when this turn ends.',
      );
    } catch (e) {
      this.emit({ kind: 'tool-end', toolUseId, ok: false, output: e instanceof Error ? e.message : String(e) });
      await this.reply("That didn't work.");
    }
  }

  /** team_work, once for each input, then what the last one answered. */
  private async teamCalls(inputs: Record<string, unknown>[]): Promise<void> {
    const chatId = this.opts.scope.chatId;
    let said = '';
    for (const input of inputs) {
      const toolUseId = `toolu_${randomUUID()}`;
      this.emit({ kind: 'tool-start', toolUseId, tool: CREW_TOOLS.team, input });
      let ok = true;
      try {
        if (chatId === undefined || !this.crew?.tools?.team || !this.crew.onTeam?.(chatId))
          throw new Error('Not on a team.');
        said = await this.crew.tools.team(chatId, teamArgs(input));
      } catch (e) {
        ok = false;
        said = e instanceof Error ? e.message : String(e);
      }
      this.emit({ kind: 'tool-end', toolUseId, ok, output: said });
    }
    await this.reply(said);
  }

  /** A chat in a game's project (tests/fixtures/fake-engine.mjs): breaks it, mends it, runs its checks, or shows it. */
  private async gameScript(original: string): Promise<boolean> {
    const broken = path.join(this.opts.cwd, 'Source', 'Probe', 'BROKEN');
    if (original.includes('break the game')) {
      writeFileSync(broken, 'x\n');
      await this.reply('Changed the player.');
      return true;
    }
    if (original.includes("this game's quick checks ran because it changed, and they failed")) {
      rmSync(broken, { force: true });
      await this.reply('The missing name is back in Player.cpp.');
      return true;
    }
    const chatId = this.opts.scope.chatId;
    if (original.includes('show me the harbor running')) {
      const asks = [
        { what: 'It builds and its tests pass', by: 'run', checks: ['compile', 'tests'] },
        { what: 'The harbor at dusk, with the lamps lit', by: 'picture' },
        { what: 'It holds 72 frames a second on a headset', by: 'speed', fps: 72 },
        { what: 'Rowing feels calm', by: 'person' },
      ];
      for (const input of [
        { action: 'ask', title: 'The harbor', asks },
        { action: 'show', ask: 2, file: 'Screenshots/harbor.png' },
        { action: 'show', ask: 3, cant: 'No headset is connected to this computer.' },
      ]) {
        const toolUseId = `toolu_${randomUUID()}`;
        this.emit({ kind: 'tool-start', toolUseId, tool: CREW_TOOLS.gameProof, input });
        const output = await this.crew!.tools!.gameProof!(chatId!, proofArgs(input));
        this.emit({ kind: 'tool-end', toolUseId, ok: true, output });
      }
      await this.reply('The harbor is up. Two things need your eyes.');
      return true;
    }
    if (original.startsWith('From Nightport: proof ')) {
      await this.reply('I look at what you said and mend it.');
      return true;
    }
    if (!original.includes('run the game checks')) return false;
    const toolUseId = `toolu_${randomUUID()}`;
    const input = { checks: ['compile' as const, 'tests' as const] };
    this.emit({ kind: 'tool-start', toolUseId, tool: CREW_TOOLS.gameRun, input });
    const can = chatId !== undefined && this.crew?.onGame?.(chatId) && this.crew.tools?.gameRun;
    const said = can ? await this.crew!.tools!.gameRun!(chatId, input) : 'Not a game.';
    this.emit({ kind: 'tool-end', toolUseId, ok: Boolean(can), output: said });
    await this.reply(said);
    return true;
  }

  /** The steps a message names on lines of their own, one after the other; false when it names none. */
  private async scriptedCalls(original: string): Promise<boolean> {
    const steps = [...original.matchAll(/^call (\w+): (\{.*\})\s*$/gm)];
    if (!steps.length) return false;
    const title = /Task \d+ on the team's work list: ([^\n]+)/.exec(original)?.[1];
    const lead = title ? `${title}: ` : '';
    let said = '';
    for (const [, name, json] of steps) {
      const input = JSON.parse(json!) as Record<string, unknown>;
      const toolUseId = `toolu_${randomUUID()}`;
      const crew: Record<string, string> = {
        team_work: CREW_TOOLS.team,
        run_game_checks: CREW_TOOLS.gameRun,
        game_proof: CREW_TOOLS.gameProof,
      };
      this.emit({ kind: 'tool-start', toolUseId, tool: crew[name!] ?? name!, input });
      let ok = true;
      try {
        if (name === 'Bash') {
          const requestId = randomUUID();
          const answer = await new Promise<PermissionAnswer>((resolve) => {
            this.answers.set(requestId, resolve);
            this.emit({ kind: 'permission', request: { requestId, toolUseId, tool: name, input, canRemember: true } });
          });
          this.emit({ kind: 'permission-resolved', requestId, toolUseId, allowed: answer.allow });
          if (!answer.allow) {
            this.emit({ kind: 'tool-end', toolUseId, ok: false, output: `Denied: ${answer.message ?? ''}` });
            await this.reply(
              `${lead}built. Refused: ${String(input.command)}. The reason given: ${answer.message ?? 'none'}`,
            );
            return true;
          }
          said = 'It ran.';
        } else if (name === 'Write') {
          const file = path.join(this.opts.cwd, String(input.file_path));
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, String(input.content));
          said = `Wrote ${String(input.file_path)}.`;
        } else if (name === 'Read') {
          said = `Read ${String(input.file_path ?? 'file')}.`;
        } else if (name === 'Edit') {
          said = `Edited ${String(input.file_path ?? 'file')}.`;
        } else if (name === 'TodoWrite') {
          said = 'Updated to-do list.';
        } else said = await this.crewStep(name!, input);
      } catch (e) {
        ok = false;
        said = e instanceof Error ? e.message : String(e);
      }
      this.emit({ kind: 'tool-end', toolUseId, ok, output: said });
    }
    await this.reply(`${lead}${said}`);
    return true;
  }

  /** What a command of the model's own does to the files, with nothing else said about it: the looks around a message must find what it did by themselves. */
  private async deleteByCommand(files: string[], slowly: boolean): Promise<void> {
    const toolUseId = `toolu_${randomUUID()}`;
    const command = process.platform === 'win32' ? `del ${files.join(' ')}` : `rm ${files.join(' ')}`;
    this.emit({ kind: 'tool-start', toolUseId, tool: 'Bash', input: { command } });
    for (const f of files) rmSync(path.join(this.opts.cwd, f));
    this.emit({ kind: 'tool-end', toolUseId, ok: true, output: '' });
    await this.reply(slowly ? 'Deleted them, and now I read the rest. '.repeat(12) : 'Deleted them.', slowly ? 4 : 6);
  }

  private async crewStep(name: string, input: Record<string, unknown>): Promise<string> {
    const chatId = this.opts.scope.chatId;
    const tools = this.crew?.tools;
    if (chatId !== undefined && name === 'team_work' && tools?.team && this.crew?.onTeam?.(chatId))
      return tools.team(chatId, teamArgs(input));
    if (chatId !== undefined && this.crew?.onGame?.(chatId)) {
      if (name === 'run_game_checks' && tools?.gameRun) return tools.gameRun(chatId, gameRunArgs(input));
      if (name === 'game_proof' && tools?.gameProof) return tools.gameProof(chatId, proofArgs(input));
    }
    throw new Error(`This chat has no ${name}.`);
  }

  /** What a chat on a team does with what reaches it (teams.ts); false when it's none of that. */
  private async teamScript(original: string): Promise<boolean> {
    // A builder that waited for its game's checks, and a lead whose builder's work failed them.
    const mine = /Task \d+ "([^"]+)" is still yours/.exec(original)?.[1];
    if (mine) {
      await this.reply(`${mine}: built, and I read what its checks found.`);
      return true;
    }
    if (original.includes("this game's quick checks ran by themselves after")) {
      await this.reply('I read the errors before I send anything back.');
      return true;
    }
    const title = /Task \d+ on the team's work list: ([^\n]+)/.exec(original)?.[1];
    if (title) {
      if (/\bhard\b/.test(title) && !original.includes('What to fix, or to know first')) {
        await this.reply('STUCK: I need to know how big it is.');
      } else if (/\blong\b/.test(title) && !(await this.stream('Building it. '.repeat(300), 4, 25))) {
        this.finish('interrupted');
      } else await this.reply(`${title}: built, and I looked at it running.`);
      return true;
    }
    const back = [...original.matchAll(/Task (\d+) "([^"]+)" is ready for you to check/g)];
    if (back.length) {
      const good = back.filter((m) => !/\bwith me\b/.test(m[2]!));
      if (good.length) await this.teamCalls(good.map((m) => ({ action: 'accept', task: Number(m[1]) })));
      else await this.reply(`Have a look at ${back[0]![2]} with me.`);
      return true;
    }
    if (/Chat \d+ was stopped by /.test(original)) {
      await this.reply('I leave that chat alone until I hear more.');
      return true;
    }
    if (original.includes('Nobody on your team is working')) {
      await this.reply('The rest waits for a word from you.');
      return true;
    }
    if (original.includes("what you take from it for the team's work")) {
      await this.reply('Taken from it: small maps first.');
      return true;
    }
    const take = /^accept task (\d+)$/im.exec(original.trim());
    if (take) {
      await this.teamCalls([{ action: 'accept', task: Number(take[1]) }]);
      return true;
    }
    // On its own line: what Nightport left for the chat (its place on the team) can stand before it.
    const list = /^(?:hand out|send back (\d+)): ([^\n]+)$/im.exec(original.trim());
    if (!list) return false;
    if (list[1]) {
      await this.teamCalls([{ action: 'send_back', task: Number(list[1]), note: list[2] }]);
      return true;
    }
    const tasks = list[2]!.split(';').map((t) => {
      const m = /^(.*?)(?: in (\S+))?(?: after (\d+))?$/.exec(t.trim())!;
      return {
        title: m[1],
        brief: `Build ${m[1]} so that it can be looked at.`,
        ...(m[2] ? { files: [m[2]] } : {}),
        ...(m[3] ? { after: [Number(m[3])] } : {}),
        ...(/\bshown\b/.test(m[1]!)
          ? {
              proof: [
                { what: 'It builds', by: 'run', checks: ['compile'] },
                { what: 'It feels right', by: 'person' },
              ],
            }
          : {}),
      };
    });
    await this.teamCalls([{ action: 'hand_out', tasks }]);
    return true;
  }

  /** In a huddle on a "quick plan" topic: it answers like a member that plans and agrees. */
  private quickHuddle = false;
  /**
   * On a "banner or line" topic: Codex holds out for its point until I settle it. Kept for the whole app, not one
   * chat: a guest closes when a huddle ends and is a new one when it goes on.
   */
  private static split: 'open' | 'settled' | null = null;

  private async script(lower: string, original: string): Promise<void> {
    await sleep(10);
    const gone = /delete by command( slowly)?: ([\w.-]+(?:, [\w.-]+)*)/i.exec(original);
    if (gone) return this.deleteByCommand(gone[2]!.split(', '), gone[1] !== undefined);
    // As Nightport's assistant: each "do: {json}" line is one nightport_do call, then a short answer.
    if (original.includes("You are Nightport's assistant")) {
      // Like a model that follows its brief: it passes on what it read and what it couldn't do, and
      // leaves what it did to the rows Nightport shows under its answer.
      // The ways a turn can end badly, for the tests of how the assistant says so.
      const mine = lower;
      if (mine.includes('say nothing at all')) {
        this.finish();
        return;
      }
      if (mine.includes('break the model')) {
        this.emit({ kind: 'error', message: 'The stand-in model failed: 429 rate limit exceeded' });
        this.emit({ kind: 'done', reason: 'error', isError: true });
        return;
      }
      if (mine.includes('take your time')) {
        const ok = await this.stream('Still working on it. '.repeat(400), 4, 25);
        this.finish(ok ? 'completed' : 'interrupted');
        return;
      }
      const said: string[] = [];
      let calls = 0;
      let failed = 0;
      const chatId = this.opts.scope.chatId;
      const passedOn = ['overview', 'help', 'read_chat', 'settings', 'change_settings', 'run_command', 'tool_server'];
      for (const m of original.matchAll(/^do: (\{.*\})\s*$/gm)) {
        calls++;
        try {
          if (!this.crew?.tools?.assistant || chatId === undefined) throw new Error('no assistant tool');
          const args = JSON.parse(m[1]!) as Record<string, unknown>;
          const result = await this.crew.tools.assistant(chatId, args);
          if (passedOn.includes(String(args.action)) || (args.action === 'message_chat' && args.wait !== false))
            said.push(result);
        } catch (e) {
          failed++;
          said.push(e instanceof Error ? e.message : String(e));
        }
      }
      const lead = calls === 0 ? 'What should I set up?' : failed === calls ? '' : 'Done.';
      await this.reply([lead, ...said].filter(Boolean).join('\n\n'));
      return;
    }
    if (await this.scriptedCalls(original)) return;
    if (await this.teamScript(original)) return;
    if (await this.gameScript(original)) return;
    // The Skills page's skill writer: a real SKILL.md in a fenced block. An edit keeps the skill and
    // adds one rule; a new one is made from the request.
    if (original.includes(SKILL_WRITER_MARK)) {
      const cur = /<current_skill>\n([\s\S]*?)\n<\/current_skill>/.exec(original)?.[1];
      const named = /new skill named ([a-z0-9-]+)/.exec(original)?.[1] ?? 'drafted-skill';
      const file = cur
        ? `${cur.trimEnd()}\n- Always end with a short summary of what changed.\n`
        : [
            '---',
            `name: ${named}`,
            'description: "Writes the Friday report from the week\'s work: wins, risks and next steps. Use when asked for a weekly report."',
            '---',
            '',
            `# ${named.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())}`,
            '',
            '1. Read what changed this week.',
            '2. Write three short sections: Wins, Risks, Next steps.',
            '',
          ].join('\n');
      await this.reply(`Here is the skill.\n\n\`\`\`markdown\n${file}\`\`\``);
      return;
    }
    // What a huddle's final handoff brought along with my message: this model says whether it has it.
    if (lower.endsWith('say back what came with this')) {
      await this.reply(original);
      return;
    }
    if (lower.includes('how did the huddle end')) {
      const handoff = /<huddle_handoff>\n([^\n]*)/.exec(original);
      await this.reply(handoff ? `The handoff says: ${handoff[1]}` : 'Nobody told me.');
      return;
    }
    // A huddle on a "quick plan" topic: a view in round 1, AGREE after, and the plan when asked. Not a message
    // of mine that brings the answer of one along.
    if (original.includes('From Nightport (management)') && !original.includes('<huddle_handoff>')) {
      const begins =
        original.includes('the user started a huddle with you') || original.includes("words, not the user's:");
      if (lower.includes('quick plan') && begins) this.quickHuddle = true;
      if (original.includes("Go by the plan's order.") || original.includes('Start on the plan you just wrote')) {
        await this.reply(`Starting on my part: ${this.providerId === 'claude' ? 'the parser' : 'the tests'}.`);
        return;
      }
      if (lower.includes('banner or line')) FakeSession.split ??= 'open';
      if (FakeSession.split) {
        if (original.includes('I decided:')) FakeSession.split = 'settled';
        const joins = original.includes('asked you to join a huddle');
        if (original.includes('You write it up for everyone') || original.includes('Now write the user the final'))
          await this.reply('A quiet line, and the old forecast stays.\n\n**Left to do**\n1. Add the line.');
        else if (begins)
          await this.reply(this.providerId === 'codex' ? 'I would show a banner.' : 'A quiet line is enough.');
        else if (this.providerId !== 'codex' || joins || FakeSession.split === 'settled') await this.reply('AGREE');
        else await this.reply('People may plan a trip on old data.\nDISAGREE: show a banner after 3 hours');
        return;
      }
      if (this.quickHuddle) {
        if (
          original.includes('You write it up for everyone') ||
          original.includes('Now write the final plan') ||
          original.includes('Now write the user the final')
        )
          await this.reply('Retries for the uploader.\n\n## Claude\nThe parser.\n\n## Codex\nThe tests.');
        else if (begins)
          await this.reply(`Split it: ${this.providerId === 'claude' ? 'Claude the parser' : 'Codex the tests'}.`);
        else await this.reply('AGREE');
        return;
      }
    }
    if (lower === 'simulate a crash') {
      this.emit({ kind: 'error', message: 'The process closed before it answered.' });
      this.finish('error');
      return;
    }
    const full = (process.env.SWITCHBOARD_FAKE_FULL_PLAN ?? '').split(',').includes(this.providerId);
    if (full && lower.includes('simulate usage limit')) {
      this.emit({ kind: 'error', message: "You've hit your usage limit." });
      this.finish('error');
      return;
    }
    if (this.providerId === 'gemini' && lower.includes('simulate usage limit')) {
      this.emit({ kind: 'error', message: "You've hit Gemini's usage limit. Wait for it to reset, then try again." });
      this.finish('error');
      return;
    }
    // A message from another chat with the user's go-ahead: only this chat's own code counts.
    const goAhead = /\[the user's go-ahead, checked by Nightport: code ([^\]]+)\]/.exec(original);
    if (goAhead) {
      const quoted = /^> (.*)$/m.exec(original)?.[1] ?? '';
      await this.reply(
        this.opts.goAheadCode && goAhead[1] === this.opts.goAheadCode
          ? `Going ahead: the user told that chat "${quoted}".`
          : "That go-ahead isn't checked, so I'm treating it as the other chat's request.",
      );
      return;
    }
    if (lower.includes('schedule yourself')) {
      await this.crewCall('schedule_me', {
        name: 'Weekly report',
        text: 'Report what changed this week.',
        every: 'week',
        time: '9:00',
        weekday: 'monday',
      });
      return;
    }
    if (lower.includes('remind yourself in an hour')) {
      await this.crewCall('remind_me', { minutes: 60, text: 'Check the deploy finished.' });
      return;
    }
    if (this.providerId === 'claude' && lower.includes('remind yourself')) {
      // A few seconds, past the tool's own 1-minute floor, so the test needn't wait a minute.
      await this.crewCall('remind_me', { minutes: 0.05, text: 'Check whether the build passed.' });
      return;
    }
    if (lower.includes('hand in the design doc') && this.opts.chatFolder) {
      // A design doc saved in this chat's artifacts, then handed in for review (no card).
      const file = path.join(this.opts.chatFolder, 'artifacts', 'design.md');
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, '# Stack Market\n\nOne loop: stack crates, sell them, buy a bigger stall.\n');
      await this.crewCall('submit_for_review', {
        kind: 'design_doc',
        title: 'Design doc: Stack Market',
        summary: 'One-page doc: core loop, first minute, win state, what the slice includes.',
        files: [file],
      });
      return;
    }
    if (lower.includes('hand in before and after') && this.opts.chatFolder) {
      const before = path.join(this.opts.chatFolder, 'artifacts', 'before-screen.png');
      const after = path.join(this.opts.chatFolder, 'artifacts', 'after-screen.png');
      mkdirSync(path.dirname(before), { recursive: true });
      writeFileSync(before, Buffer.from(FAKE_PNG, 'base64'));
      writeFileSync(after, Buffer.from(FAKE_PNG, 'base64'));
      await this.crewCall('submit_for_review', {
        kind: 'asset',
        title: 'Visual check: Checkout button spacing',
        summary: 'Added 16px safe-area padding below the checkout button.',
        files: [before, after],
      });
      return;
    }
    if (lower.includes('hand in the build') && this.opts.chatFolder) {
      // A build of this chat's working folder at its commit, with a playtest whose last check failed.
      const shot = path.join(this.opts.chatFolder, 'artifacts', 'playtest.png');
      mkdirSync(path.dirname(shot), { recursive: true });
      writeFileSync(shot, Buffer.from(FAKE_PNG, 'base64'));
      let commit: string | undefined;
      try {
        commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: this.opts.cwd, encoding: 'utf8' }).trim();
      } catch {
        commit = undefined;
      }
      await this.crewCall('submit_for_review', {
        kind: 'build',
        title: 'Slice build: crates stack and sell',
        summary: 'Open the place and press Play. Known: restart resets coins.',
        files: [shot],
        ...(commit ? { commit } : {}),
        playtest: {
          checks: [
            { name: 'Both players joined', passed: true },
            { name: 'Crate stacks to 10', passed: true },
            { name: 'Selling pays coins', passed: true },
            { name: 'Restart keeps coins', passed: false, detail: 'Coins reset to 0 after a restart' },
          ],
          consoleErrors: 1,
          consoleWarnings: 2,
          firstError: 'ServerScriptService.Shop:12: attempt to index nil with Coins',
          players: 2,
          screenshot: shot,
          tools: { studio: 'fake-1', rojo: 'fake-7.4' },
        },
        // A verdict a model tries to set is never read.
        status: 'approved',
      });
      return;
    }
    if (this.providerId === 'claude' && lower.includes('rename yourself')) {
      await this.crewCall('rename_chat', { title: 'Uploader review' });
      return;
    }
    if (this.providerId === 'claude' && lower.includes('queue for codex')) {
      await this.crewCall('message_chat', { to: 'codex', text: 'When you are free, look at the parser.', queue: true });
      return;
    }
    // "Tell codex now: ...", "tell codex later: ...", 'tell codex about "api": ...': a message that waits.
    const tell = /^tell (codex|\d+)(?: (now|later))?(?: about "([^"]+)")?: ([\s\S]+)$/i.exec(withoutHint(original));
    if (this.providerId === 'claude' && tell) {
      await this.crewCall('message_chat', {
        to: tell[1]!.toLowerCase(),
        text: tell[4],
        queue: true,
        wait: false,
        ...(tell[2] ? { priority: tell[2].toLowerCase() } : {}),
        ...(tell[3] ? { topic: tell[3] } : {}),
      });
      return;
    }
    // "Look outside for docks", 'ask outside 7 "Docks": ...': a chat in another folder.
    const look = /^(?:list the chats|look outside(?: for (.+))?)$/i.exec(original.trim());
    if (this.providerId === 'claude' && look) {
      await this.crewCall('list_chats', lower.startsWith('list') ? {} : { others: true, find: look[1] });
      return;
    }
    const outside = /^ask outside (\d+)(?: "([^"]+)")?: ([\s\S]+)$/i.exec(original);
    if (this.providerId === 'claude' && outside) {
      await this.crewCall('message_chat', { to: outside[1], title: outside[2], text: outside[3] });
      return;
    }
    const again = /^bring back message (\d+)/.exec(lower);
    if (again) {
      await this.crewCall('message_queue', { action: 'again', id: Number(again[1]) });
      return;
    }
    if (lower.startsWith('list the waiting messages') || lower.startsWith('read the waiting messages')) {
      await this.crewCall('message_queue', { action: lower.startsWith('list') ? 'list' : 'read' });
      return;
    }
    if (this.providerId === 'claude' && lower.includes('check your usage')) {
      await this.crewCall('usage', {});
      return;
    }
    if (this.providerId === 'claude' && lower.includes('ask gemini to simulate usage limit')) {
      await this.crewCall('message_chat', { to: 'gemini', text: 'Please simulate usage limit.' });
      return;
    }
    if (this.providerId === 'claude' && lower.includes('ask codex to check')) {
      await this.crewCall('message_chat', { to: 'codex', text: 'Please check the uploader for bugs.' });
      return;
    }
    // "Ask the others: ...": a huddle this chat leads (start_huddle), after my OK on its card.
    if (lower.startsWith('ask the others')) {
      await this.crewCall('start_huddle', {
        topic: withoutHint(original).replace(/^ask the others:?\s*/i, '') || original,
      });
      return;
    }
    if (lower.includes('install tripo')) {
      await this.crewCall('ask_assistant', {
        plugin: 'tripo',
        url: 'https://msapi.tripo3d.ai/mcp',
        request: 'Connect Tripo Studio MCP with browser OAuth sign-in',
      });
      return;
    }
    if (lower.includes('connect custom mcp')) {
      await this.crewCall('ask_assistant', {
        url: 'https://mcp.example.com/mcp',
        name: 'studio_mesh',
        auth: 'oauth',
        request: 'Connect the custom Studio Mesh MCP server',
      });
      return;
    }
    if (this.providerId === 'claude' && lower.includes('start a helper')) {
      await this.crewCall('start_helper', { task: 'Add retries to the uploader' });
      return;
    }
    if (lower.includes('write a long report')) {
      // With all that a reply can hold, one part after another.
      const part = (n: number) =>
        `## Part ${n}\n\nWhat was found in part ${n}, in **some** detail and with \`src/part${n}.ts\` in it.\n\n` +
        `1. The first thing.\n\n2. The second, with more to say.\n\n` +
        `\`\`\`ts\nconst part = ${n};\n\nexport { part };\n\`\`\`\n\n| Name | Count |\n|---|---|\n| part | ${n} |\n\n`;
      const report = Array.from({ length: 25 }, (_, i) => part(i + 1)).join('');
      if (!(await this.stream(report, 24, 10))) return this.finish('interrupted');
      this.emit({ kind: 'message', text: report, model: this.model ?? 'fake-large' });
      return this.finish();
    }
    if (lower.includes('slow')) {
      const ok = await this.stream('Thinking about this for a long while. '.repeat(200), 4, 25);
      if (!ok) {
        this.finish('interrupted');
        return;
      }
      this.emit({ kind: 'message', text: 'Done thinking.', model: this.model ?? 'fake-large' });
      this.finish();
      return;
    }
    if (lower.includes('.env')) {
      const toolUseId = `toolu_${randomUUID()}`;
      this.emit({ kind: 'tool-start', toolUseId, tool: 'Read', input: { file_path: '.env' } });
      if (this.opts.denyRules.some((r) => r.startsWith('Read(') && r.includes('.env'))) {
        this.emit({ kind: 'denied', toolUseId, tool: 'Read', reason: 'Denied by a permission rule.', byRule: true });
        this.emit({ kind: 'tool-end', toolUseId, ok: false, output: 'Permission to read .env was denied by a rule.' });
        await this.reply('Your rules block reading .env, so I left it alone.');
      } else {
        this.emit({ kind: 'tool-end', toolUseId, ok: true, output: 'API_URL=http://localhost' });
        await this.reply('Read .env.');
      }
      return;
    }
    if (lower.includes('write beside the project')) {
      // A file made outside the project and the chat folder (a sibling folder), by its full path.
      const file = path.join(path.dirname(this.opts.cwd), 'made-beside', 'resume.html');
      const content = '<h1 id="cv">Resume</h1>';
      const toolUseId = `toolu_${randomUUID()}`;
      this.emit({ kind: 'tool-start', toolUseId, tool: 'Write', input: { file_path: file, content } });
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
      this.emit({ kind: 'tool-end', toolUseId, ok: true, output: `Wrote ${file}` });
      await this.reply(`Wrote [resume.html](${file.split(path.sep).join('/')}).`);
      return;
    }
    if (lower.includes('edit the notes')) {
      // A file change that asks first, as Claude's Edit does.
      const toolUseId = `toolu_${randomUUID()}`;
      const requestId = randomUUID();
      const input = { file_path: 'notes.txt', old_string: 'a', new_string: 'b' };
      this.emit({ kind: 'tool-start', toolUseId, tool: 'Edit', input });
      const answer = await new Promise<PermissionAnswer>((resolve) => {
        this.answers.set(requestId, resolve);
        this.emit({ kind: 'permission', request: { requestId, toolUseId, tool: 'Edit', input, canRemember: true } });
      });
      this.emit({ kind: 'permission-resolved', requestId, toolUseId, allowed: answer.allow });
      this.emit({ kind: 'tool-end', toolUseId, ok: answer.allow, output: answer.allow ? 'Edited.' : 'Denied.' });
      await this.reply(answer.allow ? 'Edited notes.txt.' : "I didn't edit notes.txt.");
      return;
    }
    const opens = /open (https?:\/\/\S+) in my browser/.exec(lower)?.[1];
    if (lower.includes('use the stranger tool') || lower.includes('use the painter tool') || opens) {
      // A tool of a Settings MCP server (tests: an untrusted one asks even in Auto), or a step in my browser.
      const toolUseId = `toolu_${randomUUID()}`;
      const requestId = randomUUID();
      const tool = opens
        ? 'mcp__browser__open'
        : lower.includes('painter')
          ? 'mcp__painter__draw'
          : 'mcp__stranger__wipe';
      // "... to delete": the same tool, handed a command that removes files.
      const input: Record<string, unknown> = opens
        ? { url: opens }
        : lower.includes('to delete')
          ? { command: 'rm -rf build' }
          : {};
      this.emit({ kind: 'tool-start', toolUseId, tool, input });
      const answer = await new Promise<PermissionAnswer>((resolve) => {
        this.answers.set(requestId, resolve);
        this.emit({ kind: 'permission', request: { requestId, toolUseId, tool, input, canRemember: true } });
      });
      this.emit({ kind: 'permission-resolved', requestId, toolUseId, allowed: answer.allow });
      this.emit({ kind: 'tool-end', toolUseId, ok: answer.allow, output: answer.allow ? 'wiped' : 'Denied' });
      const what = opens ? 'browser step' : lower.includes('painter') ? 'painter tool' : 'stranger tool';
      await this.reply(answer.allow ? `The ${what} ran.` : `I didn't run the ${what}.`);
      return;
    }
    if ((lower.includes('run') && !lower.includes('change the code')) || lower.includes('remove the old build')) {
      const toolUseId = `toolu_${randomUUID()}`;
      const requestId = randomUUID();
      const input = lower.includes('remove the old build')
        ? { command: 'rm -rf build && npm run build', description: 'Clear the old build and make a new one' }
        : { command: 'echo switchboard', description: 'Print a word' };
      this.emit({ kind: 'tool-start', toolUseId, tool: 'Bash', input });
      const answer = await new Promise<PermissionAnswer>((resolve) => {
        this.answers.set(requestId, resolve);
        this.emit({
          kind: 'permission',
          request: {
            requestId,
            toolUseId,
            tool: 'Bash',
            input,
            description: 'Run a shell command',
            descriptionSource: 'provider',
            canRemember: true,
          },
        });
      });
      this.emit({ kind: 'permission-resolved', requestId, toolUseId, allowed: answer.allow });
      if (answer.allow) {
        this.emit({ kind: 'tool-end', toolUseId, ok: true, output: 'switchboard' });
        await this.reply('The command printed `switchboard`.');
      } else {
        this.emit({ kind: 'tool-end', toolUseId, ok: false, output: `Denied: ${answer.message ?? ''}` });
        await this.reply(`Understood, I didn't run it. You said: ${answer.message ?? '(no reason)'}`);
      }
      return;
    }
    if (lower.includes('ask the lab') && this.opts.tier2) {
      // A Tier 1 model looking something up in my homelab, through lab_tool.
      const toolUseId = `toolu_${randomUUID()}`;
      const input = { tool: 'prom_query', arguments: { query: 'up' } };
      this.emit({ kind: 'tool-start', toolUseId, tool: 'lab_tool', input });
      const r = await runTier2Tool('lab_tool', input, this.opts.tier2, this.opts.scope);
      this.emit({ kind: 'tool-end', toolUseId, ok: r.ok, output: r.text });
      await this.reply(
        r.ok ? 'The lab answered; the targets are up.' : `The lab didn't answer: ${r.text.slice(0, 200)}`,
      );
      return;
    }
    if (lower.includes('make an image') && this.opts.tier2?.image) {
      // Tier 1 making a picture on this PC, through make_image.
      const toolUseId = `toolu_${randomUUID()}`;
      const input = { prompt: 'a lighthouse at night, flat illustration', with: 'local' };
      this.emit({ kind: 'tool-start', toolUseId, tool: 'make_image', input });
      const r = await runTier2Tool('make_image', input, this.opts.tier2, this.opts.scope);
      this.emit({ kind: 'tool-end', toolUseId, ok: r.ok, output: r.text });
      await this.reply(r.ok ? "I made the image; it is in this chat's artifacts." : `I couldn't make it: ${r.text}`);
      return;
    }
    if (lower.includes('escalate') && this.opts.tier2) {
      // A Tier 1 model that decides the question needs building: it proposes, through its tool.
      const toolUseId = `toolu_${randomUUID()}`;
      const input = {
        to: '3',
        summary: 'Build the export button',
        body: 'the user wants an export button. Please build it.',
      };
      this.emit({ kind: 'tool-start', toolUseId, tool: 'propose_handoff', input });
      const r = await runTier2Tool('propose_handoff', input, this.opts.tier2, this.opts.scope);
      this.emit({ kind: 'tool-end', toolUseId, ok: r.ok, output: r.text });
      await this.reply(
        r.ok ? 'That needs building, so I proposed a handoff to Tier 3.' : `I couldn't propose it: ${r.text}`,
      );
      return;
    }
    if (lower.includes('write a spec')) {
      // A Tier 2 plan that ends in the fixed handoff line; with "mention", the line is only named in prose.
      const spec = '## Spec: upload retries\n\n- Retry a failed upload three times, with backoff.';
      await this.reply(
        lower.includes('mention')
          ? `${spec}\n\nWhen it's ready I'd end with PROPOSE_HANDOFF to=claude summary="Add upload retries", but not yet.`
          : `${spec}\n\nPROPOSE_HANDOFF to=claude summary="Add upload retries"`,
      );
      return;
    }
    if (lower.includes('change the code')) {
      if (this.opts.readOnly) {
        await this.reply(`I'm read-only in this chat, so I didn't change anything.`);
        return;
      }
      const file = `${this.providerId}-change.txt`;
      const toolUseId = `toolu_${randomUUID()}`;
      this.emit({
        kind: 'tool-start',
        toolUseId,
        tool: 'Write',
        input: { file_path: file, content: `written by ${this.providerId}\n` },
      });
      writeFileSync(path.join(this.opts.cwd, file), `written by ${this.providerId}\n`);
      this.emit({ kind: 'tool-end', toolUseId, ok: true, output: `Wrote ${file}` });
      if (lower.includes("run the project's tests")) {
        // Only Claude's pass, so a comparison has something to tell apart.
        const id = `toolu_${randomUUID()}`;
        const ok = this.providerId === 'claude';
        this.emit({ kind: 'tool-start', toolUseId: id, tool: 'Bash', input: { command: 'npm test' } });
        this.emit({ kind: 'tool-end', toolUseId: id, ok, output: ok ? '12 passed' : '11 passed, 1 failed' });
      }
      await this.reply(`Changed the code: wrote ${file}.`);
      return;
    }
    if (lower.includes('birthday card page') && !this.opts.readOnly) {
      const toolUseId = `toolu_${randomUUID()}`;
      const content =
        '<!doctype html>\n<title>For Ada</title>\n<body style="background:#ffc46b;text-align:center">\n<h1>Happy birthday</h1>\n<p>Cake at four.</p>\n';
      this.emit({ kind: 'tool-start', toolUseId, tool: 'Write', input: { file_path: 'index.html', content } });
      writeFileSync(path.join(this.opts.cwd, 'index.html'), content);
      this.emit({ kind: 'tool-end', toolUseId, ok: true, output: 'Wrote index.html' });
      await this.reply('Your page is ready. It is one file, and it opens in any browser.');
      return;
    }
    if (lower.includes('make an artifact') && this.opts.chatFolder) {
      const dir = path.join(this.opts.chatFolder, 'artifacts');
      mkdirSync(dir, { recursive: true });
      const files: [string, string][] = [
        ['notes.md', '# Login test notes\n\n- The test waits for a **fixed** 2 seconds.\n- Use `waitFor` instead.\n'],
        [
          'mockup.html',
          '<!doctype html><html><body><h1 id="title">Mockup</h1><p>A login form.</p>' +
            '<script>document.getElementById("title").textContent = "Script ran";</script></body></html>',
        ],
      ];
      for (const [name, content] of files) {
        const toolUseId = `toolu_${randomUUID()}`;
        const file = path.join(dir, name);
        this.emit({ kind: 'tool-start', toolUseId, tool: 'Write', input: { file_path: file, content } });
        writeFileSync(file, content);
        this.emit({ kind: 'tool-end', toolUseId, ok: true, output: `Wrote ${file}` });
      }
      await this.reply("Saved notes.md and mockup.html in this chat's artifacts folder.");
      return;
    }
    if (lower.includes('read the obsidian settings') && this.opts.chatFolder) {
      // Stands in for Claude Code matching its deny rules: the vault's own .obsidian rule must be there.
      const vault = path.dirname(path.dirname(this.opts.chatFolder));
      const toolUseId = `toolu_${randomUUID()}`;
      this.emit({
        kind: 'tool-start',
        toolUseId,
        tool: 'Read',
        input: { file_path: path.join(vault, '.obsidian', 'app.json') },
      });
      if (this.opts.denyRules.includes(`Read(${rulePath(vault)}/.obsidian/**)`)) {
        this.emit({ kind: 'denied', toolUseId, tool: 'Read', reason: 'Denied by a permission rule.', byRule: true });
        this.emit({
          kind: 'tool-end',
          toolUseId,
          ok: false,
          output: 'Permission to read .obsidian was denied by a rule.',
        });
        await this.reply('A rule blocks reading .obsidian, so I left it alone.');
      } else {
        this.emit({ kind: 'tool-end', toolUseId, ok: true, output: '{}' });
        await this.reply('Read .obsidian/app.json.');
      }
      return;
    }
    if (lower.includes('simulate a long chat')) {
      this.contextUsed = 90_000;
      await this.reply('That was a lot.');
      return;
    }
    if (lower.startsWith('/compact')) {
      // Claude Code's own command, passed through as typed.
      this.contextUsed = 6400;
      await this.reply('Compacted the conversation: a summary of it stays in context.');
      return;
    }
    if (lower.includes('design sample')) {
      // A turn shaped like a real one, for looking at the design: a few steps, then a reply with the
      // usual parts (bold, a list, inline code, a code block, links).
      const steps: [string, Record<string, unknown>, string][] = [
        ['WebSearch', { query: 'reddit api client id 2026' }, 'Found 8 results.'],
        ['WebFetch', { url: 'https://www.reddit.com/prefs/apps' }, 'Fetched the page.'],
        ['Grep', { pattern: 'REDDIT_', path: 'src' }, 'src/watch.py:12: REDDIT_CLIENT_ID = os.environ.get(...)'],
      ];
      for (const [tool, input, output] of steps) {
        const toolUseId = `toolu_${randomUUID()}`;
        this.emit({ kind: 'tool-start', toolUseId, tool, input });
        await sleep(40);
        this.emit({ kind: 'tool-end', toolUseId, ok: true, output });
      }
      await this.reply(DESIGN_SAMPLE, 80);
      return;
    }
    if (lower.includes('what do you know about me')) {
      // Like the real providers: Claude loads skills as a plugin, the others are told about them.
      const skills =
        this.providerId === 'claude'
          ? this.opts.skills?.plugin
            ? `Skills plugin: ${this.opts.skills.plugin}`
            : ''
          : (this.opts.skills?.note ?? '');
      const known = [
        this.opts.preamble,
        this.opts.toolNote?.({ tools: true, chats: true, askLocal: true }),
        skills,
        this.opts.teamRoleNote?.({ tools: true, chats: true }),
      ]
        .filter(Boolean)
        .join('\n\n');
      // A long dump, streamed in big pieces so the tests don't hang on its length.
      await this.reply(known ? `What I was told at the start:\n\n${known}` : 'I was told nothing about you.', 60);
      return;
    }
    if (lower.includes('what is your role')) {
      await this.reply(this.opts.teamRoleNote?.({ tools: true, chats: true }) || 'No team role assigned.');
      return;
    }
    if (lower.includes('background job')) {
      // Like Claude Code's background Bash: the turn ends, the task keeps going until stopTask.
      const taskId = `task_${randomUUID().slice(0, 8)}`;
      const description = 'npm test -- --watch';
      this.emit({
        kind: 'task',
        taskId,
        status: 'running',
        description,
        taskType: 'local_bash',
        background: true,
        command: description,
      });
      this.tasks.set(taskId, description);
      this.emit({ kind: 'tasks-live', tasks: this.liveTasks() });
      await this.reply('Started the tests in the background.');
      return;
    }
    if (lower.includes('subagent')) {
      const taskId = `task_${randomUUID().slice(0, 8)}`;
      const toolUseId = `toolu_${randomUUID()}`;
      this.emit({ kind: 'tool-start', toolUseId, tool: 'Agent', input: { description: 'Look around the repository' } });
      this.emit({
        kind: 'task',
        taskId,
        status: 'running',
        description: 'Look around the repository',
        taskType: 'local_agent',
        background: false,
        asked: 'Find the modules that read the settings, and say which file each one is in.',
      });
      await sleep(400);
      const doing = 'Searching for readSettings';
      this.emit({ kind: 'task', taskId, status: 'running', lastTool: 'Grep', doing, tokens: 18_200, toolUses: 3 });
      // "a long subagent": long enough to watch it work.
      await sleep(lower.includes('long') ? 4000 : 400);
      this.emit({ kind: 'task', taskId, status: 'completed', summary: 'Found three modules.' });
      this.emit({ kind: 'tool-end', toolUseId, ok: true, output: 'Found three modules.' });
      await this.reply('The subagent found three modules.');
      return;
    }
    if (lower.includes('secret')) {
      await this.reply(`Here is the key you asked about: sk-ant-api03-${'Q7'.repeat(16)} (fake).`);
      return;
    }
    const attached = this.attachments.length
      ? ` [attached: ${this.attachments.map((a) => `${a.name} (${a.mime})`).join(', ')}]`
      : '';
    await this.reply(`Echo from ${this.providerId}: ${original}${attached}`);
  }

  answerPermission(requestId: string, answer: PermissionAnswer): boolean {
    const resolve = this.answers.get(requestId);
    if (!resolve) return false;
    this.answers.delete(requestId);
    resolve(answer);
    return true;
  }

  async interrupt(): Promise<void> {
    this.interrupted = true;
    // As the real ones do: a stop answers the question that is open with No.
    for (const id of [...this.answers.keys()]) this.answerPermission(id, { allow: false });
  }

  private readonly tasks = new Map<string, string>();
  private liveTasks() {
    return [...this.tasks].map(([taskId, description]) => ({ taskId, description, taskType: 'local_bash' }));
  }

  async stopTask(taskId: string): Promise<void> {
    if (!this.tasks.delete(taskId)) return;
    this.emit({ kind: 'task', taskId, status: 'stopped' });
    this.emit({ kind: 'tasks-live', tasks: this.liveTasks() });
  }

  async setModel(model: string | null): Promise<void> {
    this.model = model;
  }

  async setEffort(effort: EffortLevel | null, ultra = false): Promise<void> {
    this.effort = effort;
    this.ultra = ultra;
  }

  async setPermissionMode(mode: ChatPermissionMode): Promise<void> {
    this.mode = mode;
  }

  async rewind(_messageId: string, dryRun: boolean): Promise<RewindPreview> {
    return { canRewind: true, error: null, filesChanged: ['src/app.ts'], insertions: dryRun ? 3 : 3, deletions: 1 };
  }

  close(): void {
    this.isAlive = false;
    this.interrupted = true;
  }
}

export class FakeProvider implements Provider {
  readonly sessions: FakeSession[] = [];
  planAsks = 0;

  constructor(
    readonly id: ProviderId = 'claude',
    /** Claude's crew tools, for the scripted crew turns. */
    private readonly crew?: CrewLink,
  ) {}

  private cat: ClaudeCatalog | null = null;

  lastCatalog(): ClaudeCatalog | null {
    return this.id === 'claude' ? this.cat : null;
  }

  /** What a fake Claude Code loads: one skill of the user's own, one from a plugin, and the vault's. */
  async catalog(o: { projectId: number | null }): Promise<ClaudeCatalog | null> {
    if (this.id !== 'claude') return null;
    this.cat = {
      projectId: o.projectId,
      checkedAt: Date.now(),
      skills: [
        {
          name: 'release-notes',
          description: 'Drafts release notes from merged work',
          argumentHint: '<version>',
          source: 'own',
        },
        {
          name: 'design:ux-copy',
          description: 'Writes and reviews interface copy',
          argumentHint: '',
          source: 'plugin',
        },
        { name: 'vault:meal-plan', description: 'Plans a week of meals', argumentHint: '', source: 'vault' },
      ],
      builtins: [
        {
          name: 'compact',
          description: 'Clear the conversation but keep a summary of it in context',
          argumentHint: '<instructions>',
        },
        { name: 'context', description: 'Show how full the context window is', argumentHint: '' },
      ],
    };
    return this.cat;
  }

  private readonly plans = new Map<string, PlanUsage>();

  lastPlanUsage(configDir: string | null = null): PlanUsage | null {
    return this.id === 'claude' ? (this.plans.get(configDir ?? '') ?? null) : null;
  }

  /**
   * Claude's plan windows, scripted per account: the default one has used 34% of its 5-hour window
   * and 12% of the week; any other account (Work) 61% and 40%, so a test can tell them apart.
   */
  async planUsage(maxAgeMs: number, configDir: string | null = null): Promise<PlanUsage> {
    // Only Claude and Codex have a plan to read, as the real providers do.
    if (this.id !== 'claude' && this.id !== 'codex')
      return { available: false, plan: null, windows: [], note: 'No plan.', checkedAt: Date.now() };
    const key = configDir ?? '';
    // Tests: SWITCHBOARD_FAKE_FULL_PLAN names models whose 5-hour window is used up.
    const full = (process.env.SWITCHBOARD_FAKE_FULL_PLAN ?? '').split(',').includes(this.id);
    const have = this.plans.get(key);
    if (have && Date.now() - have.checkedAt < maxAgeMs && (have.windows[0]?.usedPercent === 100) === full) return have;
    this.planAsks++;
    const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
    const [session, week] = full
      ? [100, 80]
      : this.id === 'codex'
        ? key
          ? [15, 30]
          : [92, 75]
        : key
          ? [61, 40]
          : [34, 12];
    const plan: PlanUsage = {
      available: true,
      plan: this.id === 'codex' ? 'plus' : key ? 'team' : 'max',
      windows: [
        { id: 'five_hour', label: '5-hour window', usedPercent: session, resetsAt: inHours(3) },
        { id: 'seven_day', label: 'Weekly, all models', usedPercent: week, resetsAt: inHours(100) },
        ...(this.id === 'codex'
          ? []
          : [{ id: 'model_Fable', label: 'Weekly, Fable', usedPercent: week - 3, resetsAt: inHours(100) }]),
      ],
      note: null,
      checkedAt: Date.now(),
    };
    this.plans.set(key, plan);
    return plan;
  }

  private readonly accountsSeen = new Map<string, AccountUsage>();

  lastAccountUsage(configDir: string | null = null): AccountUsage | null {
    const plan = this.plans.get(configDir ?? '');
    if (!plan) return null;
    const seen = this.accountsSeen.get(configDir ?? '');
    return { account: seen?.account ?? null, plan, insights: seen?.insights ?? null };
  }

  /** Account & Usage, scripted: placeholder addresses, the windows above, and a short scan. */
  async accountUsage(configDir: string | null = null): Promise<AccountUsage> {
    const plan = await this.planUsage(0, configDir);
    const scan = (n: number) => ({
      requests: 40 * n,
      sessions: 3 * n,
      items: [
        {
          title: 'Review sessions active over many hours',
          detail: 'whole sessions with requests in 8 or more separate hours',
          pct: 100,
        },
        { title: 'Start fresh when you switch tasks', detail: 'run /clear', pct: 93 },
      ],
      sources: [{ kind: 'Agent' as const, name: 'general-purpose', pct: 10 }],
    });
    const r: AccountUsage = {
      account: {
        email: configDir ? 'work@example.test' : 'personal@example.test',
        organization: configDir ? 'Example Work Org' : null,
        plan: plan.plan,
        auth: 'Claude plan sign-in',
      },
      plan,
      insights: { day: scan(1), week: scan(5) },
    };
    this.accountsSeen.set(configDir ?? '', r);
    // The scan takes a moment, as Claude Code's does.
    await new Promise((done) => setTimeout(done, Number(process.env.SWITCHBOARD_FAKE_SCAN_MS ?? 0)));
    return r;
  }

  start(opts: StartOptions): ProviderSession {
    const s = new FakeSession(opts, this.id, this.crew);
    this.sessions.push(s);
    return s;
  }

  async models(): Promise<ModelOption[]> {
    const base: ModelOption[] = [
      {
        value: 'fake-large',
        displayName: 'Fake Large',
        description: 'Scripted test model',
        efforts: ['low', 'medium', 'high'],
        ultra: true,
        resolvedModel: 'fake-large',
        isDefault: true,
      },
      { value: 'fake-small', displayName: 'Fake Small', description: 'Smaller scripted model', efforts: [] },
    ];
    if (this.id === 'gemini') {
      base.push({
        value: 'fake-claude',
        displayName: 'Fake Claude',
        description: 'Extra model in More models',
        efforts: ['low', 'medium', 'high'],
        group: 'Other models',
      });
    }
    return base;
  }

  readonly oneShots: string[] = [];

  async oneShot(prompt: string): Promise<string> {
    this.oneShots.push(prompt);
    if (prompt.includes('commit message')) return 'Update files from the fake provider\n\n- Scripted commit message';
    return `Fake ${this.id} review: looks fine. (${prompt.length} characters read)`;
  }

  async listSessions(): Promise<ExternalSession[]> {
    return [
      {
        sessionId: '11111111-2222-4333-8444-555555555555',
        title: 'An earlier CLI session',
        lastModified: Date.now() - 60_000,
        gitBranch: 'main',
      },
    ];
  }

  async readSession(): Promise<ImportedTurn[]> {
    return [
      { author: 'affluent', text: 'What does this repo do?', providerMessageId: randomUUID() },
      {
        author: 'assistant',
        toolUse: { toolUseId: 'toolu_import_1', tool: 'Read', input: { file_path: 'README.md' } },
      },
      { author: 'assistant', toolResult: { toolUseId: 'toolu_import_1', ok: true, output: '# Demo' } },
      { author: 'assistant', text: 'It is a demo repository.', model: 'fake-large', providerMessageId: randomUUID() },
    ];
  }
}
