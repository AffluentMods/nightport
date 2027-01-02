// Commands I type in the message box (Phase 10.5; called Tier 1 until the tiers were remade), run by
// Nightport itself. They take no
// free-form code, never call a model, and are never stored as a message or put in a transcript.
// Each one is logged in operator_commands and shown as a card.
import type { DatabaseSync } from 'node:sqlite';
import type { Logger } from '../log';
import {
  PROVIDER_NAMES,
  TIERS,
  type CardLink,
  type Chat,
  type ImageMaker,
  type MadeImage,
  type OperatorCard,
  type PlanUsage,
  type ProviderId,
  type ProviderStatus,
  type Tier,
  type TierWeek,
} from '../shared/types';
import { listNotes, searchMessages } from '../memory/tools';
import { searchVault } from '../vault/search';
import type { LabApi, LabStatus } from '../edition-layer';
import { LAB_FOR_CLAUDE_KEY } from '../mcp/servers';
import type { Handoffs } from '../store/handoffs';
import { redactText } from '../store/redact';
import type { Store } from '../store/repo';
import { EDITION } from '../edition';
import type { Tiers } from '../store/tiers';
import { MENTIONS, type Router } from './router';
import { usageReport } from '../usage';

const ALL_COMMANDS: [string, string][] = [
  ['/status', "Models and their tiers, paused chats, budgets, what's waiting for you, rule denials, this week by tier"],
  [
    '/usage [model]',
    "This chat's model's plan limits (or the named model's), and what each model used today, this week and this month",
  ],
  ['/search <words>', 'Messages and vault notes, every project'],
  ['/notes', 'Notes waiting for your approval'],
  ['/handoffs', 'Handoff drafts waiting for you'],
  ['/pause [all]', 'Pause this chat, or every chat'],
  ['/resume [all]', 'Resume this chat, or every chat'],
  ['/route <1-3>', 'Send your next message from this chat to that tier'],
  ['/route suggest <on|off>', 'A small model reads each message and suggests a better fitting model (off at first)'],
  [
    '/image [local] [16:9] <description>',
    "Make an image with Gemini (or on this computer with local), saved in this chat's artifacts",
  ],
  [
    '/helper <task>',
    'Start a helper on the helper Claude account, in its own worktree; its commits show here to merge',
  ],
  [
    '/lab [tool] [arguments]',
    'Your homelab\'s read-only tools: list them, or run one, like /lab prom_query {"query": "up"}',
  ],
  ['/help', 'This list'],
];

/** What / and /help offer: the homelab's command is only there in the private edition. */
export const COMMANDS = ALL_COMMANDS.filter(([c]) => EDITION === 'private' || !c.startsWith('/lab'));

export interface OperatorDeps {
  db: DatabaseSync;
  store: Store;
  tiers: Tiers;
  handoffs: Handoffs;
  router: Router;
  /** Pauses or resumes a chat (stopping a running turn), as the Pause button does. */
  setPaused(chatId: number, paused: boolean): Promise<unknown>;
  /** Permission requests waiting for me, per chat. */
  waitingPermissions(): { chatId: number; count: number }[];
  providerStatus(): Promise<ProviderStatus[]>;
  tier2: { spent(): number; cap(): number | null; unavailable(): string | null };
  /**
   * /usage: a plan's windows (a reading up to 10 minutes old is reused): Claude's, Codex's (ChatGPT)
   * or Gemini's (Google AI, through Antigravity). null when that model has no plan to read.
   */
  plan?(from: Chat, provider: ProviderId): Promise<PlanUsage | null>;
  /** My homelab's read-only tools (absent in tests that don't need them). */
  lab?: LabApi;
  /** /image: makes one image for this chat, and a small preview of it for the card. */
  images?: {
    make(o: { chatId: number; prompt: string; aspect?: string | null; maker?: ImageMaker | null }): Promise<MadeImage>;
    preview(file: string): string | null;
    folder(chatId: number): string;
  };
  log: Logger;
}

const money = (n: number) => `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`;
/** "182K tokens", "1.2M tokens", "300 tokens". */
const tokenWords = (n: number) =>
  `${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)} tokens`;
/** "at 9:00 PM", "Sunday at 1:15 AM". */
const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? `at ${time}`
    : `${d.toLocaleDateString('en-US', { weekday: 'long' })} at ${time}`;
};
const plain = (snippet: string) =>
  snippet
    .replace(/\[\[|\]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const cut = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}...` : s);

/** One week by tier: my messages, tokens, reroutes and overrides (the source's experiment 11). */
export function tierEconomics(db: DatabaseSync, tiers: Tiers, days = 7): TierWeek[] {
  const since = `-${days} days`;
  const tierOf = (p: string) => tiers.get(p as ProviderId)?.tier ?? null;
  const out = new Map<
    Tier,
    {
      messages: number;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
      reroutes: number;
      overrides: number;
    }
  >(TIERS.map((t) => [t, { messages: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, reroutes: 0, overrides: 0 }]));
  for (const r of db
    .prepare(
      `SELECT c.provider, COUNT(*) AS n FROM messages m JOIN chats c ON c.id = m.chat_id
       WHERE m.author = 'affluent' AND m.held_at IS NULL AND m.created_at >= datetime('now', ?) GROUP BY c.provider`,
    )
    .all(since) as { provider: string; n: number }[]) {
    const t = tierOf(r.provider);
    if (t) out.get(t)!.messages += r.n;
  }
  for (const r of db
    .prepare(
      `SELECT provider, SUM(input_tokens) AS i, SUM(output_tokens) AS o, SUM(cost_usd) AS c FROM usage_events
       WHERE created_at >= datetime('now', ?) GROUP BY provider`,
    )
    .all(since) as { provider: string; i: number; o: number; c: number }[]) {
    const t = tierOf(r.provider);
    if (!t) continue;
    const e = out.get(t)!;
    e.inputTokens += r.i;
    e.outputTokens += r.o;
    e.costUsd += r.c;
  }
  for (const r of db
    .prepare(
      `SELECT final_tier AS t, SUM(rule IN ('mention','tier','route','override')) AS moved, SUM(override) AS ov
       FROM routing_events WHERE created_at >= datetime('now', ?) AND final_tier IS NOT NULL GROUP BY final_tier`,
    )
    .all(since) as { t: Tier; moved: number; ov: number }[]) {
    const e = out.get(r.t);
    if (!e) continue;
    e.reroutes += r.moved;
    e.overrides += r.ov;
  }
  return [...out.entries()].map(([tier, e]) => ({ tier, ...e }));
}

/** This month's usage for one model: tokens and cost, and whether the numbers are exact. */
function monthUsage(db: DatabaseSync, provider: ProviderId | 'router' | 'images') {
  return db
    .prepare(
      `SELECT COALESCE(SUM(input_tokens), 0) AS i, COALESCE(SUM(output_tokens), 0) AS o,
         COALESCE(SUM(cost_usd), 0) AS c, COALESCE(MIN(exact), 1) AS exact, COUNT(*) AS n
       FROM usage_events WHERE provider = ? AND created_at >= datetime('now', 'start of month')`,
    )
    .get(provider) as { i: number; o: number; c: number; exact: number; n: number };
}

/** Whose plan each model runs on, for /usage's heading. */
const PLAN_NAMES: Partial<Record<ProviderId, string>> = {
  claude: 'Claude',
  codex: 'ChatGPT',
  gemini: 'Google AI (Gemini)',
};

export class Operator {
  constructor(private readonly deps: OperatorDeps) {}

  /** Set by the IPC layer: starts a helper chat for /helper. */
  helperStarter: ((from: Chat, task: string) => Promise<{ chat: Chat; accountName: string }>) | null = null;

  /** /helper: a worktree chat on the helper Claude account, briefed with the task. */
  private async helper(args: string, from: Chat): Promise<OperatorCard> {
    const task = args.trim();
    if (!task)
      return {
        command: '/helper',
        title: 'Tell the helper what to do',
        sections: [
          {
            rows: [
              { text: 'Like: /helper add retries to the uploader, with tests' },
              {
                text: 'It gets its own worktree and branch, on the Claude account Settings names for helpers, and this chat shows its commits to merge.',
              },
            ],
          },
        ],
      };
    if (!this.helperStarter) return { command: '/helper', title: "Helpers aren't available here", sections: [] };
    try {
      const { chat, accountName } = await this.helperStarter(from, task);
      return {
        command: '/helper',
        title: 'Helper started',
        sections: [
          {
            rows: [
              {
                text: `${chat.title}, on your ${accountName} Claude account, in its own worktree (branch ${chat.branch}).`,
                link: { kind: 'chat', projectId: chat.projectId, chatId: chat.id },
              },
              { text: 'When it commits, this chat shows the commits, ready to merge.' },
            ],
          },
        ],
      };
    } catch (e) {
      return {
        command: '/helper',
        title: "Couldn't start the helper",
        sections: [{ rows: [{ text: e instanceof Error ? e.message : String(e) }] }],
      };
    }
  }

  /**
   * /image: my description goes to the image maker I asked for (Gemini by default, ComfyUI with
   * "local"), never to a chat model. The picture is saved in this chat's artifacts folder.
   */
  private async image(args: string, from: Chat): Promise<OperatorCard> {
    const words = args.trim().split(/\s+/);
    let maker: ImageMaker | null = null;
    let aspect: string | null = null;
    while (words.length) {
      const w = words[0]!.toLowerCase();
      if (!maker && (w === 'local' || w === 'gemini')) maker = w;
      else if (!aspect && /^(1:1|4:3|3:4|16:9|9:16)$/.test(w)) aspect = w;
      else break;
      words.shift();
    }
    const prompt = words.join(' ').trim();
    if (!prompt)
      return {
        command: '/image',
        title: 'What should the image show?',
        sections: [
          {
            rows: [
              { text: 'Like: /image a lighthouse on a rocky coast at night, flat illustration' },
              { text: 'Add local to make it on this computer with ComfyUI, and 16:9, 4:3, 3:4 or 9:16 for its shape.' },
            ],
          },
        ],
      };
    if (!this.deps.images) return { command: '/image', title: "Images aren't available here", sections: [] };
    try {
      const m = await this.deps.images.make({ chatId: from.id, prompt, aspect, maker });
      const name = m.path.split(/[\\/]/).pop()!;
      const preview = this.deps.images.preview(m.path);
      return {
        command: '/image',
        title: 'Image made',
        sections: [
          {
            ...(preview ? { image: preview } : {}),
            rows: [
              {
                text: `Saved in this chat's artifacts as ${name}`,
                link: { kind: 'chatFile', path: `artifacts/${name}` },
              },
              {
                text: m.onPlan
                  ? 'Made by Gemini, on your Google plan.'
                  : m.maker === 'gemini'
                    ? `Made by Gemini (${m.model}), about ${money(m.costUsd)}.`
                    : 'Made by ComfyUI on this computer, free.',
              },
            ],
          },
        ],
      };
    } catch (e) {
      return {
        command: '/image',
        title: "Couldn't make the image",
        sections: [{ rows: [{ text: e instanceof Error ? e.message : String(e) }] }],
      };
    }
  }

  /** Runs one command for the chat I typed it in, logs it, and returns its card. */
  async run(name: string, args: string, from: Chat): Promise<OperatorCard> {
    let card: OperatorCard;
    switch (name) {
      case 'status':
        card = await this.status();
        break;
      // /budget was the month's money; /usage has it, and more.
      case 'usage':
      case 'budget':
        card = await this.usage(args, from);
        break;
      case 'search':
        card = this.search(args);
        break;
      case 'notes':
        card = this.notes();
        break;
      case 'handoffs':
        card = this.handoffsCard();
        break;
      case 'pause':
      case 'resume':
        card = await this.pause(name === 'pause', args, from);
        break;
      case 'route':
        card = this.route(args, from);
        break;
      case 'lab':
        card = await this.lab(args, from);
        break;
      case 'helper':
        card = await this.helper(args, from);
        break;
      case 'image':
        card = await this.image(args, from);
        break;
      case 'help':
        card = this.help('/help', 'Commands');
        break;
      default:
        card = this.help(`/${name}`, name ? `There's no /${cut(name, 30)} command` : 'Commands');
    }
    const args1 = redactText(args.slice(0, 200)).value;
    this.deps.db
      .prepare('INSERT INTO operator_commands (chat_id, command, args, summary) VALUES (?, ?, ?, ?)')
      .run(from.id, `/${name}`.slice(0, 40), args1, card.title.slice(0, 200));
    this.deps.log.info('operator_command', { chatId: from.id, command: `/${name}`.slice(0, 40) });
    return card;
  }

  /**
   * /lab: my homelab's read-only tools. Alone it lists them (asking the lab each time); with a
   * tool's name and JSON arguments it runs that tool. The result shows on the card only: it isn't
   * stored, logged or sent to a model. The card's title never carries it either.
   */
  private async lab(args: string, from: Chat): Promise<OperatorCard> {
    const lab = this.deps.lab;
    if (!lab) return { command: '/lab', title: "The lab isn't set up here", sections: [] };
    // In a Claude chat with the lab off for Claude: where to turn it on, so Claude can use it itself.
    const forClaude =
      from.provider === 'claude' && this.deps.store.getSetting<unknown>(LAB_FOR_CLAUDE_KEY, false) !== true
        ? [
            {
              rows: [
                { text: "Claude can't use these on its own in this chat yet." },
                {
                  text: 'Turn on Use the lab in Claude chats',
                  link: { kind: 'page', page: 'settings', at: 'lab-for-claude' } as CardLink,
                },
              ],
            },
          ]
        : [];
    const signedIn = (s: LabStatus) => ({
      text: s.appKey
        ? 'Using the lab app key from Settings.'
        : s.signedIn
          ? `Signed in to the lab until ${new Date(s.expiresAt!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
          : 'Not signed in. The next /lab opens the sign-in in your browser.',
    });
    const refused = (command: string, text: string): OperatorCard => ({
      command,
      title: 'The lab refused the app key',
      sections: [
        {
          rows: [
            { text },
            { text: 'Settings, Extra tools, Lab AI', link: { kind: 'page', page: 'settings', at: 'lab-for-claude' } },
          ],
        },
      ],
    });
    const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
    const m = /^(\S+)\s*([\s\S]*)$/.exec(args.trim());
    const word = m?.[1] ?? '';
    if (word === 'sign-out' || word === 'signout') {
      await lab.signOut();
      return {
        command: '/lab sign-out',
        title: 'Signed out of the lab',
        sections: [
          {
            rows: [
              {
                text: lab.status().appKey
                  ? 'The sign-in token is gone. The app key in Settings is still used until you remove it.'
                  : 'The token is gone. The next /lab signs in again in your browser.',
              },
            ],
          },
        ],
      };
    }
    if (!word || word === 'tools') {
      try {
        const { tools, excluded } = await lab.listTools();
        return {
          command: '/lab',
          title: `${tools.length} read-only tool${tools.length === 1 ? '' : 's'} in the lab`,
          sections: [
            {
              heading: 'Read-only tools',
              rows: tools.map((t) => ({
                text: t.description ? `${t.name}: ${cut(plain(t.description), 160)}` : t.name,
              })),
            },
            ...(excluded.length
              ? [{ heading: 'Not marked read-only, so never called', rows: [{ text: excluded.join(', ') }] }]
              : []),
            { rows: [{ text: 'Run one: /lab prom_query {"query": "up"}' }, signedIn(lab.status())] },
            ...forClaude,
          ],
        };
      } catch (e) {
        if ((e as { kind?: string }).kind === 'appkey') return refused('/lab', reason(e));
        return { command: '/lab', title: "Couldn't reach the lab", sections: [{ rows: [{ text: reason(e) }] }] };
      }
    }
    const command = `/lab ${cut(word, 40)}`;
    const rest = m![2]!.trim();
    let input: unknown = {};
    if (rest)
      try {
        input = JSON.parse(rest);
      } catch {
        input = null;
      }
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return {
        command,
        title: 'Arguments must be a JSON object',
        sections: [
          { rows: [{ text: 'Like /lab prom_query {"query": "up"}. Leave them out for a tool that takes none.' }] },
        ],
      };
    const r = await lab.call(word, input as Record<string, unknown>);
    if (r.refused) return refused(command, r.text);
    return {
      command,
      title: r.ok ? 'Result' : 'Failed',
      sections: [
        r.ok ? { heading: 'As the lab sent it', rows: [], pre: r.text } : { rows: [{ text: r.text }] },
        { rows: [signedIn(lab.status())] },
      ],
    };
  }

  private help(command: string, title: string): OperatorCard {
    return {
      command,
      title,
      sections: [
        {
          rows: COMMANDS.map(([c, d]) => ({ text: `${c}: ${d}` })),
        },
        {
          heading: 'Prefixes',
          rows: [
            { text: "@claude, @sonnet, @codex, @gemini, @ollama: send to that model's chat" },
            { text: '!1, !2, !3: send to the first model in that tier that is on and ready' },
          ],
        },
      ],
    };
  }

  private async status(): Promise<OperatorCard> {
    const { db, store, tiers, handoffs } = this.deps;
    const statuses = new Map((await this.deps.providerStatus()).map((s) => [s.id, s]));
    const t2 = this.deps.tier2.unavailable();
    // Claude through the API is in Tier 1 but off while there's no key: not worth a line.
    const shown = tiers.list().filter((t) => t.provider !== 'claude-api' || t.enabled || t2 !== 'no key');
    const models = shown.map((t) => {
      const s = statuses.get(t.provider as ProviderId);
      const state = !t.enabled
        ? 'off'
        : t.provider === 'claude-api' && t2
          ? t2 === 'no key'
            ? 'no key'
            : t2 === 'cap'
              ? 'monthly cap reached'
              : 'busy (resting after errors)'
          : s && !s.ok
            ? `not ready: ${cut(s.detail, 60)}`
            : 'ready';
      return { text: `Tier ${t.tier}: ${PROVIDER_NAMES[t.provider as ProviderId]}, ${state}` };
    });
    const paused = db
      .prepare(
        'SELECT id, project_id AS projectId, title FROM chats WHERE paused_at IS NOT NULL AND archived_at IS NULL',
      )
      .all() as { id: number; projectId: number; title: string }[];
    const spent = this.deps.tier2.spent();
    const cap = this.deps.tier2.cap();
    const router = monthUsage(db, 'router');
    const images = monthUsage(db, 'images');
    const waiting = this.deps.waitingPermissions();
    const drafts = handoffs.waiting();
    const notes = listNotes(db, 'pending').length;
    const denials = (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM tool_events WHERE decision = 'rule_denied' AND created_at >= datetime('now', '-1 day')",
        )
        .get() as { n: number }
    ).n;
    const week = tierEconomics(db, tiers);
    const chatLink = (id: number): CardLink => ({ kind: 'chat', projectId: store.getChat(id).projectId, chatId: id });
    return {
      command: '/status',
      title: 'Status',
      sections: [
        { heading: 'Models', rows: models },
        {
          heading: 'Paused chats',
          rows: paused.length
            ? paused.map((c) => ({ text: c.title, link: { kind: 'chat', projectId: c.projectId, chatId: c.id } }))
            : [{ text: 'None' }],
        },
        {
          heading: 'Money this month',
          rows: [
            // The API lines only once there's a key, or something was spent on one.
            ...(t2 !== 'no key' || spent > 0
              ? [
                  {
                    text: `Claude (API): ${money(spent)}${cap !== null ? ` of ${money(cap)} (${cap > 0 ? Math.round((spent / cap) * 100) : 100}%)` : ', no cap'}, exact`,
                  },
                ]
              : []),
            ...(t2 !== 'no key' || router.c > 0 ? [{ text: `Router: ${money(router.c)}, exact` }] : []),
            {
              text: images.n > 0 ? `Images: ${images.n}, about ${money(images.c)} for Gemini's` : 'Images: none yet',
            },
          ],
        },
        {
          heading: 'Waiting for you',
          rows: [
            ...waiting.map((w) => ({
              text: `${w.count} permission request${w.count === 1 ? '' : 's'} in "${store.getChat(w.chatId).title}"`,
              link: chatLink(w.chatId),
            })),
            {
              text: `${drafts} handoff draft${drafts === 1 ? '' : 's'}`,
              link: { kind: 'page', page: 'handoffs' } as CardLink,
            },
            {
              text: `${notes} note${notes === 1 ? '' : 's'} to approve`,
              link: { kind: 'page', page: 'notes' } as CardLink,
            },
          ],
        },
        { heading: 'Rule denials in the last 24 hours', rows: [{ text: String(denials) }] },
        {
          heading: 'This week by tier',
          rows: week.map((w) => ({
            text: `Tier ${w.tier}: ${w.messages} message${w.messages === 1 ? '' : 's'}, ${w.inputTokens + w.outputTokens} tokens, ${money(w.costUsd)}, ${w.reroutes} rerouted, ${w.overrides} overridden`,
          })),
        },
      ],
    };
  }

  /** Nightport's own command names (and the old ones it still answers), so others can go to Claude Code. */
  knows(name: string): boolean {
    return name === 'budget' || name === 'tiers' || COMMANDS.some(([c]) => c.slice(1).split(' ')[0] === name);
  }

  /**
   * /usage [model]: the Claude plan's windows, then what each model used today, this week and this
   * month (with the month's money and the API key's cap). Folded in /budget.
   */
  private async usage(args: string, from: Chat): Promise<OperatorCard> {
    const want = args.trim().toLowerCase();
    const only: ProviderId | 'router' | null = want
      ? want === 'router'
        ? 'router'
        : (MENTIONS[want] ?? (want === 'claude-api' || want === 'api' ? 'claude-api' : null))
      : null;
    if (want && !only)
      return {
        command: '/usage',
        title: `There's no model called ${cut(want, 30)}`,
        sections: [{ rows: [{ text: 'Try /usage, or /usage claude, codex, gemini, ollama, sonnet or router.' }] }],
      };
    const report = usageReport(this.deps.db);
    // The plan of the model this chat is on (Gemini's in a Gemini chat), or of the one named.
    const planOf: ProviderId | null =
      only && only !== 'router'
        ? only === 'claude-api'
          ? null
          : only
        : from.provider === 'claude-api'
          ? 'claude'
          : from.provider;
    const plan = planOf && this.deps.plan ? await this.deps.plan(from, planOf).catch(() => null) : null;
    const sections: OperatorCard['sections'] = [];
    if (planOf && plan?.available)
      sections.push({
        heading: `${PLAN_NAMES[planOf] ?? PROVIDER_NAMES[planOf]} plan${plan.plan ? ` (${plan.plan})` : ''}`,
        rows: plan.windows.map((w) => ({
          text: `${w.label}: ${Math.round(w.usedPercent)}% used${w.resetsAt ? `, resets ${when(w.resetsAt)}` : ''}`,
        })),
      });
    else if (planOf && plan && !plan.available && plan.note)
      sections.push({ heading: `${PLAN_NAMES[planOf] ?? PROVIDER_NAMES[planOf]} plan`, rows: [{ text: plan.note }] });
    const PERIODS = { today: 'Today', week: 'This week', month: 'This month' } as const;
    const cap = this.deps.tier2.cap();
    for (const p of report.periods) {
      const rows = p.rows
        .filter((r) => (only ? r.provider === only : true))
        .map((r) => {
          const name =
            r.provider === 'router' ? 'Router' : r.provider === 'images' ? 'Images' : PROVIDER_NAMES[r.provider];
          const turns =
            r.provider === 'images' ? `${r.messages} made` : `${r.messages} turn${r.messages === 1 ? '' : 's'}`;
          const tokens = r.provider === 'images' ? '' : `, ${tokenWords(r.inputTokens + r.outputTokens)}`;
          const paid =
            r.spentUsd > 0
              ? `, ${money(r.spentUsd)} charged${p.key === 'month' && r.provider === 'claude-api' ? (cap !== null ? ` of ${money(cap)}` : ', no cap') : ''}`
              : r.provider === 'claude'
                ? ', on your plan'
                : '';
          return { text: `${name}: ${turns}${tokens}${paid}` };
        });
      sections.push({ heading: PERIODS[p.key], rows: rows.length ? rows : [{ text: 'Nothing yet.' }] });
    }
    return { command: only ? `/usage ${want}` : '/usage', title: 'Usage', sections };
  }

  private search(args: string): OperatorCard {
    const query = args.trim();
    if (!query)
      return {
        command: '/search',
        title: 'Search',
        sections: [{ rows: [{ text: 'Write what to look for: /search <words>' }] }],
      };
    const messages = searchMessages(this.deps.db, { query, limit: 8 });
    const notes = searchVault(this.deps.db, { query, limit: 8 });
    return {
      command: '/search',
      title: `Search: ${cut(query, 60)}`,
      sections: [
        {
          heading: 'Messages',
          rows: messages.length
            ? messages.map((m) => ({
                text: `${m.projectName} / ${m.chatTitle}: ${cut(plain(m.snippet))}`,
                link: { kind: 'chat', projectId: m.projectId, chatId: m.chatId, messageId: m.messageId } as CardLink,
              }))
            : [{ text: 'No messages match.' }],
        },
        {
          heading: 'Notes',
          rows: notes.length
            ? notes.map((n) => ({
                text: `${n.title}: ${cut(plain(n.snippet))}`,
                link: { kind: 'note', path: n.path } as CardLink,
              }))
            : [{ text: 'No notes match.' }],
        },
      ],
    };
  }

  private notes(): OperatorCard {
    const pending = listNotes(this.deps.db, 'pending');
    return {
      command: '/notes',
      title: `Notes waiting for you: ${pending.length}`,
      sections: [
        {
          rows: pending.length
            ? pending.map((n) => ({
                text: `${n.source}: ${cut(n.text)}`,
                link: { kind: 'page', page: 'notes' } as CardLink,
              }))
            : [{ text: 'Nothing waiting.' }],
        },
      ],
    };
  }

  private handoffsCard(): OperatorCard {
    const drafts = this.deps.handoffs.list({ status: 'draft' });
    return {
      command: '/handoffs',
      title: `Handoffs waiting for you: ${drafts.length}`,
      sections: [
        {
          rows: drafts.length
            ? drafts.map((h) => ({
                text: `${PROVIDER_NAMES[h.proposer]} to Tier ${h.targetTier}: ${cut(h.summary)}`,
                link: { kind: 'handoff', id: h.id } as CardLink,
              }))
            : [{ text: 'Nothing waiting.' }],
        },
      ],
    };
  }

  private async pause(paused: boolean, args: string, from: Chat): Promise<OperatorCard> {
    const all = args.trim().toLowerCase() === 'all';
    const verb = paused ? 'Paused' : 'Resumed';
    if (!all) {
      await this.deps.setPaused(from.id, paused);
      return {
        command: paused ? '/pause' : '/resume',
        title: `${verb} this chat`,
        sections: [
          {
            rows: [
              {
                text: paused
                  ? `${PROVIDER_NAMES[from.provider]} won't answer here until you /resume. What you write is kept.`
                  : 'Replies are back on. Anything you wrote while paused waits for "Send to".',
              },
            ],
          },
        ],
      };
    }
    const ids = (
      this.deps.db
        .prepare(`SELECT id FROM chats WHERE archived_at IS NULL AND paused_at IS ${paused ? 'NULL' : 'NOT NULL'}`)
        .all() as { id: number }[]
    ).map((r) => r.id);
    for (const id of ids) await this.deps.setPaused(id, paused);
    return {
      command: paused ? '/pause all' : '/resume all',
      title: `${verb} ${ids.length} chat${ids.length === 1 ? '' : 's'}`,
      sections: [
        { rows: [{ text: paused ? 'No model answers anywhere until you /resume all.' : 'Every chat answers again.' }] },
      ],
    };
  }

  private route(args: string, from: Chat): OperatorCard {
    const suggest = /^suggest(?:\s+(on|off))?$/i.exec(args.trim());
    if (suggest) {
      if (suggest[1]) this.deps.router.setSuggesting(suggest[1].toLowerCase() === 'on');
      const on = this.deps.router.suggesting;
      return {
        command: '/route suggest',
        title: `Suggestions are ${on ? 'on' : 'off'}`,
        sections: [
          {
            rows: [
              {
                text: on
                  ? 'Your local model, or Claude through the API when it has a key, reads each message and says when another model fits it better. Turn it off with /route suggest off.'
                  : 'A message goes to the chat you type it in and nothing else reads it. Turn suggestions on with /route suggest on.',
              },
            ],
          },
        ],
      };
    }
    const m = /^([123])$/.exec(args.trim());
    if (!m)
      return {
        command: '/route',
        title: 'Route where?',
        sections: [{ rows: [{ text: 'Use /route 1, /route 2 or /route 3, or /route suggest on.' }] }],
      };
    const tier = Number(m[1]) as Tier;
    const pick = this.deps.router.pickInTier(from.projectId, tier, from);
    if (!pick)
      return {
        command: '/route',
        title: `No model in Tier ${tier} is on and ready`,
        sections: [
          { rows: [{ text: 'Nothing changed. /status shows the models of each tier, and which are on and ready.' }] },
        ],
      };
    this.deps.router.setOverride(from.id, tier);
    return {
      command: `/route ${tier}`,
      title: `Your next message goes to Tier ${tier}`,
      sections: [
        {
          rows: [
            {
              text: `It goes to ${PROVIDER_NAMES[pick.provider]}${pick.chat ? ` in "${pick.chat.title}"` : ', in a new chat'}, once.`,
            },
          ],
        },
      ],
    };
  }
}
